import type { Pool } from 'pg';
import { buildAiConfig } from '../ai.config';
import { createGateway, type AiConfig, type LlmPort } from '@/shared/ai';
import { config } from '@/shared/config/config';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { createDb, createPool, type Db } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { systemClock, type Clock } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { createNotify, createSmtpEmailPort, type Notify } from '@/modules/notify';
import { createIdentity, type Identity } from '@/modules/identity';
import { createJobs, type Jobs } from '@/modules/jobs';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { createEvaluation } from '@/modules/evaluation';
import { createIdempotency } from '@/shared/http/idempotency';
import { createFileStore } from '@/shared/storage';

/** The composition root: the only place long-lived infrastructure and modules are created and wired. */
export type Container = {
  pool: Pool;
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  aiConfig: AiConfig;
  llm: LlmPort;
  runtime: JobsRuntime;
  notify: Notify;
  identity: Identity;
  jobs: Jobs;
  pipeline: Pipeline;
  idempotent: ReturnType<typeof createIdempotency>;
};

function build(): Container {
  const cfg = config();
  logger.level = cfg.LOG_LEVEL;
  const pool = createPool(cfg.DATABASE_URL, cfg.ROLE === 'worker' ? 5 : 10);
  const db = createDb(pool);
  const clock = systemClock;
  const aiConfig = buildAiConfig({
    dataClass: cfg.AI_DATA_CLASS,
    appEnv: cfg.APP_ENV,
    keys: cfg,
    ollamaBaseUrl: cfg.OLLAMA_BASE_URL,
  });
  // Throws on AI_DATA_CLASS=real with an unapproved provider, so startup fails (ADR-006).
  const llm = createGateway({ db, config: aiConfig, clock, keys: cfg });
  const runtime = createJobsRuntime({ db, connectionString: cfg.DATABASE_URL });
  const notify = createNotify({
    db,
    publisher: runtime.publisher,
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
  notify.register(runtime);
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
  const audit = createAuditWriter(clock);
  const jobs = createJobs({ db, clock, audit, publisher: runtime.publisher });
  const files = createFileStore(db);
  const pipeline = createPipeline({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    jobs,
    files,
  });
  createEvaluation({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    jobs,
    pipeline,
    files,
    llm,
    aiConfig,
    emailOf: identity.getEmail,
    appUrl: cfg.APP_URL,
  }).register(runtime);
  const idempotent = createIdempotency(db, clock);
  return { pool, db, clock, audit, aiConfig, llm, runtime, notify, identity, jobs, pipeline, idempotent };
}

// Survives Next dev hot reloads so we never open a second pool or worker.
const g = globalThis as unknown as { __niyogContainer?: Container };

export const getContainer = (): Container => (g.__niyogContainer ??= build());

/** Called once from instrumentation.ts, after every module has registered its handlers in build(). */
export async function startBackground(): Promise<void> {
  const c = getContainer();
  await c.runtime.start({ worker: config().ROLE !== 'web' });
  logger.info({ role: config().ROLE }, 'background jobs started');
}
