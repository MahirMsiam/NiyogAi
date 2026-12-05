import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { DomainError, newId, type Clock } from '@/shared/kernel';
import { toProblem } from './problem';
import { idempotencyKeys } from './schema';

const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Replays the first successful response for 24 h (03 §E). Keys are per user, so nobody can read
 * another's response. Failures are not stored, so they can be retried.
 * shortcut: two simultaneous requests both run (the command must be safe to repeat) and expired
 * rows stay until reused; add a reservation row and a purge job when either matters.
 */
export function createIdempotency(db: Db, clock: Clock) {
  return async (key: string | null, userId: string, fn: () => Promise<Response>): Promise<Response> => {
    if (!key || key.length > 200)
      return toProblem(
        new DomainError('validation_failed', 'An Idempotency-Key header is required'),
        newId(),
      );
    const now = clock.now();
    const [stored] = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.userId, userId),
          eq(idempotencyKeys.key, key),
          gt(idempotencyKeys.createdAt, new Date(now.getTime() - TTL_MS)),
        ),
      );
    if (stored)
      return new Response(stored.body, {
        status: stored.status,
        headers: { 'content-type': 'application/json' },
      });
    const response = await fn();
    if (response.ok) {
      const row = { status: response.status, body: await response.clone().text(), createdAt: now };
      await db
        .insert(idempotencyKeys)
        .values({ userId, key, ...row })
        .onConflictDoUpdate({ target: [idempotencyKeys.userId, idempotencyKeys.key], set: row });
    }
    return response;
  };
}
