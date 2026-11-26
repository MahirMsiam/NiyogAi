import type { Pool } from 'pg';
import { config } from '@/shared/config/config';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { createDb, createPool, type Db } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { systemClock, type Clock } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';

/** The composition root: the only place long-lived infrastructure is created and wired. */
export type Container = { pool: Pool; db: Db; clock: Clock; audit: AuditWriter; jobs: JobsRuntime };

function build(): Container {
  const cfg = config();
  logger.level = cfg.LOG_LEVEL;
  const pool = createPool(cfg.DATABASE_URL, cfg.ROLE === 'worker' ? 5 : 10);
  const db = createDb(pool);
  return {
    pool,
    db,
    clock: systemClock,
    audit: createAuditWriter(systemClock),
    jobs: createJobsRuntime({ db, connectionString: cfg.DATABASE_URL }),
  };
}

// Survives Next dev hot reloads so we never open a second pool or worker.
const g = globalThis as unknown as { __niyogContainer?: Container };

export const getContainer = (): Container => (g.__niyogContainer ??= build());

/** Called once from instrumentation.ts. Modules register their handlers before this starts the worker. */
export async function startBackground(): Promise<void> {
  const c = getContainer();
  await c.jobs.start({ worker: config().ROLE !== 'web' });
  logger.info({ role: config().ROLE }, 'background jobs started');
}
