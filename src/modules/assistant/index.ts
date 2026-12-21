import type { AuditWriter } from '@/shared/audit';
import type { Pipeline } from '@/modules/pipeline';
import type { LlmPort } from '@/shared/ai';
import type { Db } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { createCaps, type CapLimits } from './application/caps';
import { createChat } from './application/chat';
import { createKnowledge } from './application/knowledge';
import { createPurge } from './application/purge';
import { createConversationRepo } from './infrastructure/conversation-repo';
import { createPgRetriever } from './infrastructure/pg-retriever';

type CoreDeps = { db: Db; clock: Clock; audit: AuditWriter; minScore: number };

/** The knowledge base, its access-filtered retriever, daily caps and the purge job (no model needed: used by the seed too). */
export function createAssistantCore(deps: CoreDeps) {
  const purge = createPurge(deps);
  return {
    knowledge: createKnowledge(deps),
    retriever: createPgRetriever(deps),
    caps: createCaps(deps.db),
    purgeExpired: purge.purgeExpired,
    register: (runtime: JobsRuntime): void => {
      purge.register(runtime);
    },
  };
}

/** Assistant, knowledge base and practice mode. So far: the knowledge base and the chat. */
export function createAssistant(
  deps: CoreDeps & {
    llm: LlmPort;
    /** Read-only: the assistant can list the signed-in user's applications and nothing else (A4). */
    pipeline: Pick<Pipeline, 'getApplicationsForUser'>;
    limits: Pick<CapLimits, 'user' | 'ip' | 'pub' | 'global'>;
    hrContact: string;
    appEnv: string;
  },
) {
  const core = createAssistantCore(deps);
  return {
    ...core,
    hrContact: deps.hrContact,
    chat: createChat({
      ...deps,
      retriever: core.retriever,
      caps: core.caps,
      repo: createConversationRepo(deps.db),
    }),
  };
}
export type Assistant = ReturnType<typeof createAssistant>;
export type { KnowledgeView } from './application/knowledge';
export type { RetrievedChunk, Retriever } from './application/retriever';
export type { CapKind, CapLimits, CapWho } from './application/caps';
export { chatInput, type ChatReply, type ChatRequest } from './application/chat';
export {
  createInput as knowledgeCreateInput,
  editInput as knowledgeEditInput,
} from './application/knowledge';
