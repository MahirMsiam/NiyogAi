import { sql } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import type { AccessLevel } from '@/shared/kernel';
import { parseLevel } from '../domain/knowledge';
import type { RetrievedChunk, Retriever } from '../application/retriever';

const TOP = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The one definition of "visible at this level": retrieval and the history replay check both use it, so they cannot drift. */
const visibleAt = (level: AccessLevel) => sql`d.status = 'published'
             AND c.document_version = d.version
             AND c.min_access_level <= ${level}
             AND d.min_access_level <= ${level}`;

/**
 * Lexical retrieval: `simple` full text (websearch syntax, so operators in the user's text are inert) plus trigram
 * word similarity, which also matches Bangla word forms. Rows are filtered by level and publication first; rank and
 * cut-off apply only to the rows that passed.
 * shortcut: scores every visible chunk (no index use); fine for a few hundred chunks, switch to `<%` or an embedding adapter beyond that.
 */
export function createPgRetriever(deps: { db: Db; minScore: number }): Retriever {
  return {
    async retrieve(level: AccessLevel, query: string, limit = TOP) {
      if (parseLevel(level) === null) throw new RangeError('level must be an integer from 0 to 5');
      const q = query.trim();
      if (!q) return [];
      const take = Math.max(1, Math.min(limit, TOP));
      const rows = await deps.db.execute<{
        id: string;
        document_id: string;
        title: string;
        content: string;
        lang: string;
        score: number;
      }>(sql`
        SELECT id, document_id, title, content, lang, score FROM (
          SELECT c.id, c.document_id, d.title, c.content, c.lang,
                 ts_rank(c.tsv, websearch_to_tsquery('simple', ${q}))
                   + word_similarity(${q}, c.content) AS score
            FROM assistant.chunks c
            JOIN assistant.knowledge_documents d ON d.id = c.document_id
           WHERE ${visibleAt(level)}
        ) ranked
        WHERE score >= ${deps.minScore}
        ORDER BY score DESC, id
        LIMIT ${take}`);
      return rows.rows.map((r) => ({
        id: r.id,
        documentId: r.document_id,
        title: r.title,
        content: r.content,
        lang: r.lang,
        score: Number(r.score),
      })) satisfies RetrievedChunk[];
    },
    async visibleChunkIds(level: AccessLevel, ids: string[]) {
      if (parseLevel(level) === null) throw new RangeError('level must be an integer from 0 to 5');
      const wanted = [...new Set(ids.filter((i) => UUID.test(i)))];
      if (wanted.length === 0) return new Set<string>();
      const rows = await deps.db.execute<{ id: string }>(sql`
        SELECT c.id FROM assistant.chunks c
          JOIN assistant.knowledge_documents d ON d.id = c.document_id
         WHERE ${visibleAt(level)} AND c.id IN (${sql.join(
           wanted.map((i) => sql`${i}::uuid`),
           sql`, `,
         )})`);
      return new Set(rows.rows.map((r) => r.id));
    },
  };
}
