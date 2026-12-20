import { and, like, lt, or, sql } from 'drizzle-orm';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { idempotencyKeys } from '@/shared/http/schema';
import type { JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { usageCounters } from '../infrastructure/schema';
import { dhakaDay } from './caps';

const HOUR = 3_600_000;
export const COUNTER_RETENTION_DAYS = 7;
export const REPLAY_RETENTION_HOURS = 24;

/**
 * Deletes what the assistant and practice only need for a short while (design A6). The stored
 * idempotency key is `METHOD /path key`, so the path is matched after the method.
 * shortcut: messages, conversations (30 days) and practice rows are purged by the tasks that add those
 * tables (B3, C4): extend `purgeAll` there.
 */
export function createPurge(deps: { db: Db; clock: Clock }) {
  async function purgeAll(tx: Tx): Promise<void> {
    const now = deps.clock.now();
    const counterCutoff = dhakaDay(new Date(now.getTime() - COUNTER_RETENTION_DAYS * 24 * HOUR));
    await tx.delete(usageCounters).where(lt(usageCounters.day, sql`${counterCutoff}::date`));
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
