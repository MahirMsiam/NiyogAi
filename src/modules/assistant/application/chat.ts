import { z } from 'zod';
import type { SessionUser } from '@/modules/identity';
import type { Pipeline } from '@/modules/pipeline';
import { assistantChatReplySchema, loadPrompt, type LlmPort } from '@/shared/ai';
import { DomainError, err, newId, ok, type Clock, type Locale, type Result } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { getCorrelationId } from '@/shared/observability/request-context';
import bn from '../../../../messages/bn.json';
import en from '../../../../messages/en.json';
import { stripUrls, validCitations } from '../domain/answer';
import { MAX_MESSAGE_CHARS, MAX_OUTPUT_TOKENS, buildChatInput, type ChatTurn } from '../domain/chat-input';
import type { ConversationRepo } from '../infrastructure/conversation-repo';
import type { CapLimits, CapWho, Caps } from './caps';
import { resolveMode } from './mode';
import type { Retriever } from './retriever';
import { statusLines, statusSourceTitle } from './status-block';

const MESSAGES = { bn, en };
const uuid = z.uuid();

/** The only request shape. Strict: a `level`, `mode` or `history` key is a validation error and never reaches the service. */
export const chatInput = z.strictObject({
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  conversationId: uuid.optional(),
});

export type ChatReply = { answer: string; sources: { id: string; title: string }[] };
export type ChatDeps = {
  llm: LlmPort;
  retriever: Retriever;
  caps: Caps;
  repo: ConversationRepo;
  clock: Clock;
  /** The only way into another module's data, and read-only (A4). */
  pipeline: Pick<Pipeline, 'getApplicationsForUser'>;
  limits: Pick<CapLimits, 'user' | 'ip' | 'pub' | 'global'>;
  hrContact: string;
  appEnv: string;
};
export type ChatRequest = {
  /** The session user, or null. Mode and level come only from this (A1, A6). */
  user: SessionUser | null;
  /** From `clientIp(request)`: null when missing or implausible. Used only for public callers. */
  ip: string | null;
  /** The language for fixed replies when there is no user (public). */
  locale: Locale;
  message: string;
  conversationId?: string;
};

/**
 * One assistant message (design "Assistant message flow"). Order: resolve the caller, take cap slots, retrieve at
 * the server's level, build the status block, call the model, check the answer in code, store the turn. The
 * assistant has no write path: its only dependency on another module is the read-only application list.
 */
export function createChat(deps: ChatDeps) {
  const fixed = (locale: Locale, key: 'noAnswer' | 'tryLater' | 'overCap'): Result<ChatReply> =>
    ok({ answer: MESSAGES[locale].assistant.reply[key].replace('{email}', deps.hrContact), sources: [] });
  const dev = deps.appEnv === 'dev' || deps.appEnv === 'test';

  return {
    async reply(req: ChatRequest): Promise<Result<ChatReply>> {
      const who = resolveMode(req.user);
      const locale = req.user && who.userId ? req.user.locale : req.locale;

      let convo = req.conversationId;
      if (!who.userId)
        convo = undefined; // public and staff keep nothing
      else if (convo) {
        const owner = await deps.repo.owner(convo);
        if (owner && owner !== who.userId) return err(new DomainError('not_found', 'Conversation not found'));
      }

      let ip = req.ip;
      if (!who.userId && ip === null) {
        // Without an address there is no per-IP cap; only dev and test (the e2e proxy writes none) may go on.
        if (!dev) return err(new DomainError('forbidden', 'The request has no usable client address'));
        ip = 'unknown';
      }
      const capWho: CapWho = who.userId
        ? { kind: 'chat', userId: who.userId }
        : { kind: 'chat', ip: ip!, pub: true };
      const takenAt = deps.clock.now();
      const admitted = await deps.caps.take(capWho, deps.limits, takenAt);
      if (!admitted) return fixed(locale, 'overCap');
      // The cap guards the model budget, so a turn that never reached the model gives its slot back (same
      // instant as `take`, so the same Dhaka day). A call that reached it, even a failed one, stays charged.
      const refund = async (reply: Result<ChatReply>) => {
        await deps.caps
          .release(capWho, deps.limits, takenAt)
          .catch((e: unknown) => logger.warn({ errorType: (e as Error)?.name }, 'cap release failed'));
        return reply;
      };

      // Built by code from the session's own applications, before and independent of the message text (A5).
      const apps = who.mode === 'candidate' ? await deps.pipeline.getApplicationsForUser(who.userId!) : [];
      const status = statusLines(apps, locale);
      const hasStatus = status.length > 0;

      const chunks = await deps.retriever.retrieve(who.level, req.message, 3);
      if (chunks.length === 0 && !hasStatus) return refund(fixed(locale, 'noAnswer'));

      const history = convo ? await replayable(who.level, who.userId!, convo, hasStatus) : [];
      const prompt = loadPrompt('assistant.chat', 2);
      const res = await deps.llm.complete({
        purpose: 'assistant.chat',
        prompt,
        input: buildChatInput({ statusLines: status, sources: chunks, history, message: req.message }),
        schema: assistantChatReplySchema,
        maxTokens: MAX_OUTPUT_TOKENS,
        correlationId: getCorrelationId(),
      });
      if (!res.ok) {
        // quota_deferred means no provider was called; timeout, invalid_output and exhausted may have cost tokens.
        const fresh = res.error.code === 'quota_deferred';
        const reply = fixed(locale, 'tryLater'); // nothing is stored
        return fresh ? refund(reply) : reply;
      }

      const allowed = new Set([...chunks.map((c) => c.id), ...(hasStatus ? ['status'] : [])]);
      const used = validCitations(res.value.value.usedChunkIds, allowed);
      const answer = stripUrls(res.value.value.answer);
      if (used.length === 0 || !answer || !res.value.value.answerable) return fixed(locale, 'noAnswer');

      const title = new Map(chunks.map((c) => [c.id, c.title]));
      const sources = used.map((id) => ({
        id,
        title: id === 'status' ? statusSourceTitle(apps, locale) : title.get(id)!,
      }));
      if (who.userId && who.mode !== 'public') {
        const stored = await deps.repo.append(
          { userId: who.userId, mode: who.mode, id: convo ?? newId(), now: deps.clock.now() },
          req.message,
          // Every chunk the model saw, not only the cited ones: any of them may have shaped the answer (A2).
          { content: answer, chunkIds: [...allowed] },
        );
        if (!stored) return err(new DomainError('not_found', 'Conversation not found'));
      }
      return ok({ answer, sources });
    },
  };

  /**
   * Earlier turns for the prompt (A2): every user turn, and an assistant turn only if each chunk the model was handed can be
   * retrieved now at the current level (one SQL, the retriever's own filter), and `status` only if there is a status block now.
   */
  async function replayable(
    level: Parameters<Retriever['retrieve']>[0],
    userId: string,
    convo: string,
    hasStatus: boolean,
  ) {
    const stored = await deps.repo.history(userId, convo);
    const cited = stored.flatMap((t) =>
      t.role === 'assistant' ? t.chunkIds.filter((i) => i !== 'status') : [],
    );
    const visible = cited.length ? await deps.retriever.visibleChunkIds(level, cited) : new Set<string>();
    return stored
      .filter(
        (t) => t.role === 'user' || t.chunkIds.every((id) => (id === 'status' ? hasStatus : visible.has(id))),
      )
      .map((t): ChatTurn => ({ role: t.role, content: t.content }));
  }
}
export type Chat = ReturnType<typeof createChat>;
