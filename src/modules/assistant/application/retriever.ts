import type { AccessLevel } from '@/shared/kernel';

export type RetrievedChunk = {
  id: string;
  documentId: string;
  title: string;
  content: string;
  lang: string;
  score: number;
};

/**
 * Finds knowledge text for a user. The level is a required, typed argument and the filter runs in the query,
 * so text above the level never reaches application memory (A1). Implementations must filter exactly, never after ranking.
 */
export interface Retriever {
  retrieve(level: AccessLevel, query: string, limit?: number): Promise<RetrievedChunk[]>;
  /** Which of these chunk ids may be shown to this level right now (same filter as `retrieve`). */
  visibleChunkIds(level: AccessLevel, ids: string[]): Promise<Set<string>>;
}
