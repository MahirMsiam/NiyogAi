import { and, desc, eq, sql } from 'drizzle-orm';
import { withTx, type Db } from '@/shared/db/client';
import { conversations, messages } from './schema';

export type StoredTurn = { role: 'user' | 'assistant'; content: string; chunkIds: string[] };
const HISTORY_ROWS = 12;

/** Server-held chat turns for candidates and employees. Every read and write is scoped to the owner. */
export function createConversationRepo(db: Db) {
  return {
    /** The owner of this conversation id, or null when there is no such conversation. */
    async owner(id: string): Promise<string | null> {
      const [row] = await db
        .select({ userId: conversations.userId })
        .from(conversations)
        .where(eq(conversations.id, id));
      return row?.userId ?? null;
    },
    /** The latest turns of this user's conversation, oldest first. Another user's id finds nothing. */
    async history(userId: string, id: string): Promise<StoredTurn[]> {
      const rows = await db
        .select({ role: messages.role, content: messages.content, chunkIds: messages.chunkIds })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(and(eq(conversations.id, id), eq(conversations.userId, userId)))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(HISTORY_ROWS);
      return rows
        .reverse()
        .map((r) => ({ role: r.role as StoredTurn['role'], content: r.content, chunkIds: r.chunkIds }));
    },
    /**
     * Stores a question and its answer. Creates the conversation when the id is new; returns false (and stores
     * nothing) when the id already belongs to someone else.
     */
    async append(
      u: { userId: string; mode: 'candidate' | 'employee'; id: string; now: Date },
      question: string,
      answer: { content: string; chunkIds: string[] },
    ): Promise<boolean> {
      return withTx(db, async (tx) => {
        await tx
          .insert(conversations)
          .values({ id: u.id, userId: u.userId, mode: u.mode, createdAt: u.now, lastAt: u.now })
          .onConflictDoNothing();
        const [mine] = await tx
          .update(conversations)
          .set({ lastAt: u.now, mode: u.mode })
          .where(and(eq(conversations.id, u.id), eq(conversations.userId, u.userId)))
          .returning({ id: conversations.id });
        if (!mine) return false;
        // The database clock orders the turns: clock_timestamp() differs per row, so the question sorts before its answer.
        await tx.insert(messages).values([
          {
            conversationId: u.id,
            role: 'user',
            content: question,
            chunkIds: [],
            createdAt: sql`clock_timestamp()`,
          },
          {
            conversationId: u.id,
            role: 'assistant',
            content: answer.content,
            chunkIds: answer.chunkIds,
            createdAt: sql`clock_timestamp()`,
          },
        ]);
        return true;
      });
    },
  };
}
export type ConversationRepo = ReturnType<typeof createConversationRepo>;
