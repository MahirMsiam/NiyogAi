import type { AuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import type { Clock } from '@/shared/kernel';
import { createKnowledge } from './application/knowledge';
import { createPgRetriever } from './infrastructure/pg-retriever';

/** Assistant, knowledge base and practice mode. So far: the knowledge base and its access-filtered retriever. */
export function createAssistant(deps: { db: Db; clock: Clock; audit: AuditWriter; minScore: number }) {
  return {
    knowledge: createKnowledge(deps),
    retriever: createPgRetriever(deps),
  };
}
export type Assistant = ReturnType<typeof createAssistant>;
export type { KnowledgeView } from './application/knowledge';
export type { RetrievedChunk, Retriever } from './application/retriever';
export {
  createInput as knowledgeCreateInput,
  editInput as knowledgeEditInput,
} from './application/knowledge';
