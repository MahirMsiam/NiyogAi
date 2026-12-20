import { and, like, lt, or, sql } from 'drizzle-orm';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { idempotencyKeys } from '@/shared/http/schema';
import type { JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import {
  conversations,
  messages,
  practiceAnswers,
  practiceSessions,
  usageCounters,
} from '../infrastructure/schema';
import { dhakaDay } from './caps';

const HOUR = 3_600_000;
export const COUNTER_RETENTION_DAYS = 7;
export const REPLAY_RETENTION_HOURS = 24;
export const CHAT_RETENTION_DAYS = 30;
export const PRACTICE_RETENTION_DAYS = 30;

/**
 * Deletes what the assistant and practice only need for a short while (design A6). The stored
 * idempotency key is `METHOD /path key`, so the path is matched after the method.
 * Chat turns and conversations go after 30 days (04 section 5), practice sessions too.
 */
export function createPurge(deps: { db: Db; clock: Clock }) {
  async function purgeAll(tx: Tx): Promise<void> {
    const now = deps.clock.now();
    const counterCutoff = dhakaDay(new Date(now.getTime() - COUNTER_RETENTION_DAYS * 24 * HOUR));
    const chatCutoff = new Date(now.getTime() - CHAT_RETENTION_DAYS * 24 * HOUR);
    await tx.delete(messages).where(lt(messages.createdAt, chatCutoff));
    // Older turns of a live conversation go above; an idle conversation goes with whatever is left of it.
    await tx.delete(conversations).where(lt(conversations.lastAt, chatCutoff));
    await tx.delete(usageCounters).where(lt(usageCounters.day, sql`${counterCutoff}::date`));
    // Transcripts normally go inside the scoring transaction; this catches an abandoned or crashed session.
    await tx
      .delete(practiceAnswers)
      .where(lt(practiceAnswers.createdAt, new Date(now.getTime() - REPLAY_RETENTION_HOURS * HOUR)));
    await tx
      .delete(practiceSessions)
      .where(lt(practiceSessions.createdAt, new Date(now.getTime() - PRACTICE_RETENTION_DAYS * 24 * HOUR)));
    await tx
      .delete(idempotencyKeys)
      .where(
        and(
          lt(idempotencyKeys.createdAt, new Date(now.getTime() - REPLAY_RETENTION_HOURS * HOUR)),
          or(
            like(idempotencyKeys.key, 'POST /api/v1/assistant/%'),
            like(idempotencyKeys.key, 'POST /api/v1/practice/%'),
          ),
        ),
      );
  }
  return {
    purgeExpired: () => withTx(deps.db, purgeAll),
    register(runtime: JobsRuntime): void {
      // Idempotent: a second tick finds nothing left to delete.
      runtime.registerCron('assistant.purge', '45 0 * * *', 'Asia/Dhaka', (_firedAt, tx) => purgeAll(tx));
    },
  };
}
