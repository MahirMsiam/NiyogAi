import { createHash } from 'node:crypto';
import type { Db } from '@/shared/db/client';
import { DomainError, err, ok, type Clock } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { validateAiConfig } from './config';
import { createHealth } from './health';
import { createOpenAiTransport } from './openai-compatible';
import { commit, nextReset, reserve, type Reservation } from './quota';
import { aiCalls } from './schema';
import {
  BUDGET_CLASS,
  type AiConfig,
  type AiFailureKind,
  type ApiKeyEnv,
  type BudgetClass,
  type ChatMessage,
  type ChatTransport,
  type LlmPort,
  type ProviderConfig,
} from './types';

const TIMEOUT_MS = 30_000;
const REPAIR = 'Return only valid JSON matching the schema';

export type AiCallRecord = Omit<typeof aiCalls.$inferInsert, 'id' | 'createdAt'>;

export interface AiStore {
  reserve(
    p: ProviderConfig,
    budgetClass: BudgetClass,
    estTokens: number,
    now: Date,
    estAudioSeconds?: number,
  ): Promise<Reservation | null>;
  commit(r: Reservation, usedTokens: number, usedAudioSeconds?: number): Promise<void>;
  log(call: AiCallRecord): Promise<string>;
}

export const createDbStore = (db: Db): AiStore => ({
  reserve: (p, budgetClass, estTokens, now, audio) => reserve(db, p, budgetClass, estTokens, now, audio),
  commit: (r, usedTokens, usedAudio) => commit(db, r, usedTokens, usedAudio),
  async log(call) {
    const [row] = await db.insert(aiCalls).values(call).returning({ id: aiCalls.id });
    return row!.id;
  },
});

type Deps = { config: AiConfig; clock: Clock; transport: ChatTransport };

export function createGatewayWithStore({
  store,
  config,
  clock,
  transport,
}: Deps & { store: AiStore }): LlmPort {
  const valid = validateAiConfig(config, config.dataClass);
  if (!valid.ok) throw valid.error;
  const health = createHealth(clock);
  const providers = new Map(config.providers.map((p) => [p.id, p]));

  return {
    async complete({ purpose, prompt, input, schema, maxTokens, correlationId, jobId }) {
      const budgetClass = BUDGET_CLASS[purpose];
      const promptVersion = String(prompt.version);
      const base = {
        purpose,
        promptVersion,
        inputHash: createHash('sha256').update(input).digest('hex'),
        correlationId,
        jobId,
      };
      const resets: Date[] = [];
      let unhealthy = false;
      let failure: AiFailureKind | undefined;

      route: for (const id of config.routes[purpose]) {
        const p = providers.get(id)!;
        if (!health.isHealthy(id)) {
          unhealthy = true;
          continue;
        }
        const call = { ...base, provider: p.id, model: p.model };
        const messages: ChatMessage[] = [
          { role: 'system', content: prompt.system },
          { role: 'user', content: input },
        ];

        for (let repaired = false; ; repaired = true) {
          const now = clock.now();
          // Bangla uses more tokens per character than English, hence 3 rather than 4.
          const chars = messages.reduce((n, m) => n + m.content.length, 0);
          const reservation = await store.reserve(p, budgetClass, Math.ceil(chars / 3) + maxTokens, now);
          if (!reservation) {
            resets.push(nextReset(p, now));
            continue route;
          }

          const started = clock.now().getTime();
          let reply;
          try {
            reply = await transport.chat(p, messages, {
              purpose,
              input,
              maxTokens,
              timeoutMs: TIMEOUT_MS,
            });
          } catch (e) {
            // The reservation stays spent: the provider may have counted the request.
            const { name, status } = e as { name?: string; status?: number };
            failure = name === 'APIConnectionTimeoutError' ? 'timeout' : 'provider_error';
            health.failure(id);
            // Only the error's type and status: a provider message can echo the input.
            logger.warn({ provider: id, purpose, errorType: name, status }, 'AI call failed');
            await store.log({
              ...call,
              inputTokens: 0,
              outputTokens: 0,
              latencyMs: clock.now().getTime() - started,
              outcome: failure === 'timeout' ? 'timeout' : 'error',
            });
            continue route;
          }

          health.success(id);
          const { input: inputTokens, output: outputTokens } = reply.usage;
          // A provider that reports no usage keeps the estimate.
          if (inputTokens + outputTokens > 0) {
            await store.commit(reservation, inputTokens + outputTokens);
          }
          const parsed = schema.safeParse(parseJson(reply.content));
          const aiCallId = await store.log({
            ...call,
            inputTokens,
            outputTokens,
            latencyMs: clock.now().getTime() - started,
            outcome: parsed.success ? 'ok' : 'invalid_output',
          });
          if (parsed.success) {
            return ok({
              value: parsed.data,
              aiCallId,
              provider: p.id,
              model: p.model,
              promptVersion,
            });
          }
          if (repaired) return failed('invalid_output');
          messages.push({ role: 'assistant', content: reply.content }, { role: 'user', content: REPAIR });
        }
      }

      // Defer only when quota is the sole obstacle; anything else is worth an ordinary retry.
      if (!failure && !unhealthy && resets.length > 0) {
        const retryAt = new Date(Math.min(...resets.map((d) => d.getTime())));
        await store.log({
          ...base,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 0,
          outcome: 'quota_deferred',
        });
        return err(new DomainError('quota_deferred', 'AI quota is used up.', { retryAt }));
      }
      return failed(failure ?? 'all_providers_exhausted');
    },
  };
}

export const createGateway = ({
  db,
  keys = {},
  transport = createOpenAiTransport({ keys }),
  ...deps
}: Omit<Deps, 'transport'> & {
  db: Db;
  keys?: Partial<Record<ApiKeyEnv, string | undefined>>;
  transport?: ChatTransport;
}): LlmPort => createGatewayWithStore({ ...deps, transport, store: createDbStore(db) });

const failed = (kind: AiFailureKind) => err(new DomainError('conflict', `AI call failed: ${kind}`, { kind }));

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
