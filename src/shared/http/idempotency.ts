import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { DomainError, newId, type Clock } from '@/shared/kernel';
import { toProblem } from './problem';
import { idempotencyKeys } from './schema';

/**
 * The stored key: the client's key scoped to method and path, so reusing one on another route or
 * question runs again instead of replaying an unrelated answer. A changed body under the same key is
 * not detected (shortcut: hash the body into the key when a client needs that).
 * The replay comes before the command's own role check, so a staff answer is also scoped to the role and
 * second factor that earned it. Candidate and employee share one scope: accepting an offer turns one into
 * the other, and a retry of that request must still replay.
 */
export function scopedKey(request: Request, user: { role: string; mfaVerified: boolean }): string | null {
  const key = request.headers.get('idempotency-key');
  const rights = ['candidate', 'employee'].includes(user.role) ? 'own' : `${user.role}:${user.mfaVerified}`;
  return key ? `${request.method} ${new URL(request.url).pathname} ${rights} ${key}` : null;
}

const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Replays the first successful response for 24 h (03 §E). Keys are per user, so nobody can read
 * another's response. Failures are not stored, so they can be retried. A request that arrives while the
 * same one is running waits for it and gets the same answer. Expired rows go in the nightly assistant.purge.
 * shortcut: the running requests are per-instance memory, add a reservation row before running more than one instance.
 */
export function createIdempotency(db: Db, clock: Clock) {
  const running = new Map<string, Promise<Response>>();
  return async (key: string | null, userId: string, fn: () => Promise<Response>): Promise<Response> => {
    if (!key || key.length > 400)
      return toProblem(
        new DomainError('validation_failed', 'An Idempotency-Key header is required'),
        newId(),
      );
    const id = `${userId} ${key}`;
    let answer = running.get(id);
    if (!answer) {
      answer = replayOrRun(key, userId, fn).finally(() => running.delete(id));
      running.set(id, answer);
    }
    return (await answer).clone(); // a body can be read once, and several callers may hold this one
  };

  async function replayOrRun(key: string, userId: string, fn: () => Promise<Response>): Promise<Response> {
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
  }
}
