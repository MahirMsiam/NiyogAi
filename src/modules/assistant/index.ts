import type { AuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { createCaps } from './application/caps';
import { createKnowledge } from './application/knowledge';
import { createPurge } from './application/purge';
import { createPgRetriever } from './infrastructure/pg-retriever';

/** Assistant, knowledge base and practice mode. So far: the knowledge base, its access-filtered retriever, daily caps and the purge job. */
export function createAssistant(deps: { db: Db; clock: Clock; audit: AuditWriter; minScore: number }) {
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
export type Assistant = ReturnType<typeof createAssistant>;
export type { KnowledgeView } from './application/knowledge';
export type { RetrievedChunk, Retriever } from './application/retriever';
export type { CapKind, CapLimits, CapWho } from './application/caps';
export {
  createInput as knowledgeCreateInput,
  editInput as knowledgeEditInput,
} from './application/knowledge';
