import type { Pool } from 'pg';
import { config } from '@/shared/config/config';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { createDb, createPool, type Db } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { systemClock, type Clock } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { createNotify, createSmtpEmailPort, type Notify } from '@/modules/notify';
import { createIdentity, type Identity } from '@/modules/identity';

/** The composition root: the only place long-lived infrastructure and modules are created and wired. */
export type Container = {
  pool: Pool;
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  jobs: JobsRuntime;
  notify: Notify;
  identity: Identity;
};

function build(): Container {
  const cfg = config();
  logger.level = cfg.LOG_LEVEL;
  const pool = createPool(cfg.DATABASE_URL, cfg.ROLE === 'worker' ? 5 : 10);
  const db = createDb(pool);
  const clock = systemClock;
  const jobs = createJobsRuntime({ db, connectionString: cfg.DATABASE_URL });
  const notify = createNotify({
    db,
    publisher: jobs.publisher,
    clock,
    allowlist: cfg.EMAIL_ALLOWLIST,
    email: createSmtpEmailPort({
      host: cfg.SMTP_HOST,
      port: cfg.SMTP_PORT,
      user: cfg.SMTP_USER,
      pass: cfg.SMTP_PASS,
      from: cfg.MAIL_FROM,
    }),
  });
  notify.register(jobs);
  const identity = createIdentity({
    db,
    clock,
    secret: cfg.BETTER_AUTH_SECRET,
    baseURL: cfg.APP_URL,
    dataEncryptionKey: cfg.DATA_ENCRYPTION_KEY,
    sendOtp: (to, code) =>
      notify.sendNow({
        to,
        template: 'otp',
        locale: 'bn',
        data: { code },
        idempotencyKey: `otp:${to}:${clock.now().getTime()}`,
      }),
  });
  return { pool, db, clock, audit: createAuditWriter(clock), jobs, notify, identity };
}

// Survives Next dev hot reloads so we never open a second pool or worker.
const g = globalThis as unknown as { __niyogContainer?: Container };

export const getContainer = (): Container => (g.__niyogContainer ??= build());

/** Called once from instrumentation.ts, after every module has registered its handlers in build(). */
export async function startBackground(): Promise<void> {
  const c = getContainer();
  await c.jobs.start({ worker: config().ROLE !== 'web' });
  logger.info({ role: config().ROLE }, 'background jobs started');
}
