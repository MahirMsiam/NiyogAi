import type { Pool } from 'pg';
import { buildAiConfig, STT_PROVIDER } from '../ai.config';
import {
  createFakeSttTransport,
  createFakeTransport,
  createGateway,
  createOpenAiSttTransport,
  createSttGateway,
  fakeScript,
  type AiConfig,
  type LlmPort,
  type SttPort,
} from '@/shared/ai';
import { config } from '@/shared/config/config';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { createDb, createPool, type Db } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { systemClock, type Clock } from '@/shared/kernel';
import { logger } from '@/shared/observability/logger';
import { createNotify, createSmtpEmailPort, type Notify } from '@/modules/notify';
import { createIdentity, type Identity } from '@/modules/identity';
import { createJobs, type Jobs } from '@/modules/jobs';
import {
  assessmentQueue,
  createAuditSampling,
  createOversight,
  createPipeline,
  reviewRequestService,
  staffQueue,
  type AuditSampling,
  type Pipeline,
} from '@/modules/pipeline';
import {
  createAssessmentReader,
  createAssessmentSummaries,
  createScreeningSummaries,
  createEvaluation,
  createScreeningReader,
  type Evaluation,
} from '@/modules/evaluation';
import {
  createAnalytics,
  createFairness,
  createGroups,
  createPauses,
  type Analytics,
  type Fairness,
  type Groups,
  type Pauses,
} from '@/modules/trust';
import { createScheduling, type Scheduling } from '@/modules/scheduling';
import { createFakeVerifier, createOnboarding, type Onboarding } from '@/modules/onboarding';
import { createAssistant, type Assistant } from '@/modules/assistant';
import { composeFeedback } from './container-feedback';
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
  stt: SttPort;
  runtime: JobsRuntime;
  notify: Notify;
  identity: Identity;
  groups: Groups;
  jobs: Jobs;
  pipeline: Pipeline;
  assessment: Evaluation['assessment'];
  feedback: ReturnType<typeof composeFeedback>;
  accommodations: Evaluation['accommodations'];
  assessmentQueue: ReturnType<typeof assessmentQueue>;
  pauses: Pauses;
  fairness: Fairness;
  analytics: Analytics;
  scheduling: Scheduling;
  onboarding: Onboarding;
  assistant: Assistant;
  auditSampling: AuditSampling;
  staffQueue: ReturnType<typeof staffQueue>;
  reviewRequests: ReturnType<typeof reviewRequestService>;
  oversight: ReturnType<typeof createOversight>;
  idempotent: ReturnType<typeof createIdempotency>;
};

function build(): Container {
  const cfg = config();
  logger.level = cfg.LOG_LEVEL;
  const pool = createPool(cfg.DATABASE_URL, cfg.ROLE === 'worker' ? 30 : 10);
  const db = createDb(pool);
  const clock = systemClock;
  const base = buildAiConfig({
    dataClass: cfg.AI_DATA_CLASS,
    appEnv: cfg.APP_ENV,
    keys: cfg,
    ollamaBaseUrl: cfg.OLLAMA_BASE_URL,
    fake: cfg.AI_FAKE,
  });
  // AI_FAKE is refused by config outside dev/test. Shadow mode is off so the fake can advance a candidate.
  const aiConfig = cfg.AI_FAKE
    ? {
        ...base,
        shadow: { ...base.shadow, 'screening.fit': false, 'written.score': false, 'voice.score': false },
      }
    : base;
  // Throws on AI_DATA_CLASS=real with an unapproved provider, so startup fails (ADR-006).
  const llm = createGateway({
    db,
    config: aiConfig,
    clock,
    keys: cfg,
    transport: cfg.AI_FAKE ? createFakeTransport(fakeScript) : undefined,
  });
  const stt = createSttGateway({
    db,
    provider: STT_PROVIDER,
    dataClass: cfg.AI_DATA_CLASS,
    clock,
    transport: cfg.AI_FAKE ? createFakeSttTransport(cfg.APP_ENV) : createOpenAiSttTransport({ keys: cfg }),
  });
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
  const audit = createAuditWriter(clock);
  const identity = createIdentity({
    db,
    clock,
    audit,
    secret: cfg.BETTER_AUTH_SECRET,
    baseURL: cfg.APP_URL,
    dataEncryptionKey: cfg.DATA_ENCRYPTION_KEY,
    // Config only lets dev/test move this off 20, so production keeps Better Auth's default of 3.
    otpRequestsPerMin: cfg.AUTH_RATE_LIMIT_PER_MIN === 20 ? undefined : cfg.AUTH_RATE_LIMIT_PER_MIN,
    sendOtp: (to, code) =>
      notify.sendNow({
        to,
        template: 'otp',
        locale: 'bn',
        data: { code },
        idempotencyKey: `otp:${to}:${clock.now().getTime()}`,
      }),
  });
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
  const pauses = createPauses({ db, clock, audit });
  const fairness = createFairness({ db, pauses, jobs, limitPct: cfg.FAIRNESS_RATIO_LIMIT_PCT });
  fairness.register(runtime);
  const evaluation = createEvaluation({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    jobs,
    pipeline,
    files,
    pauses,
    llm,
    stt,
    aiConfig,
    emailOf: identity.getEmail,
    appUrl: cfg.APP_URL,
  });
  evaluation.register(runtime);
  const assessmentReader = createAssessmentReader({ db, jobs, pipeline, emailOf: identity.getEmail });
  const staff = staffQueue({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    jobs,
    screening: createScreeningReader(db),
    summaries: createScreeningSummaries(db),
    assessment: assessmentReader,
    emailOf: identity.getEmail,
    appUrl: cfg.APP_URL,
  });
  const reviewRequests = reviewRequestService({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    jobs,
    emailOf: identity.getEmail,
    appUrl: cfg.APP_URL,
  });
  const auditSampling = createAuditSampling({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    screening: createScreeningReader(db),
    // Wired here so pipeline never imports trust.
    onReviewed: pauses.evaluateAudit,
  });
  auditSampling.register(runtime);
  const scheduling = createScheduling({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    appUrl: cfg.APP_URL,
    jobs,
    identity,
    pipeline,
    assessmentSummaries: createAssessmentSummaries(db),
  });
  scheduling.register(runtime);
  const onboarding = createOnboarding({
    db,
    clock,
    audit,
    publisher: runtime.publisher,
    notify,
    jobs,
    identity,
    pipeline,
    appUrl: cfg.APP_URL,
    files,
    dataEncryptionKey: cfg.DATA_ENCRYPTION_KEY,
    // Config refuses the fake outside dev, test and demo and with real data. With no adapter the verify job
    // fails, so a document stays pending and nothing is marked verified.
    verifier:
      cfg.DOCUMENT_VERIFIER === 'fake'
        ? createFakeVerifier()
        : {
            name: 'none',
            verify: async () => {
              throw new Error('No document verifier is configured');
            },
          },
  });
  onboarding.register(runtime);
  const assistant = createAssistant({
    db,
    clock,
    audit,
    minScore: cfg.ASSISTANT_MIN_SCORE,
    llm,
    stt,
    practiceLimits: { userDaily: cfg.PRACTICE_USER_DAILY, globalDaily: cfg.PRACTICE_GLOBAL_DAILY },
    pipeline,
    limits: {
      user: cfg.ASSISTANT_CHAT_USER_DAILY,
      ip: cfg.ASSISTANT_CHAT_PUBLIC_IP_DAILY,
      pub: cfg.ASSISTANT_CHAT_PUBLIC_DAILY,
      global: cfg.ASSISTANT_CHAT_GLOBAL_DAILY,
    },
    // Dev and test have no real HR address; this one can never receive mail.
    hrContact: cfg.HR_CONTACT_EMAIL ?? 'hr@shapla.invalid',
    appEnv: cfg.APP_ENV,
  });
  assistant.register(runtime);
  identity.register(runtime, audit);
  const idempotent = createIdempotency(db, clock);
  return {
    pool,
    db,
    clock,
    audit,
    aiConfig,
    llm,
    stt,
    runtime,
    notify,
    identity,
    groups: createGroups({ db, audit }),
    jobs,
    pipeline,
    assessment: evaluation.assessment,
    feedback: composeFeedback(evaluation.feedback, scheduling.vivaFeedback),
    accommodations: evaluation.accommodations,
    assessmentQueue: assessmentQueue({
      db,
      jobs,
      assessment: assessmentReader,
      summaries: createAssessmentSummaries(db),
    }),
    pauses,
    fairness,
    analytics: createAnalytics({ db, jobs }),
    scheduling,
    onboarding,
    assistant,
    auditSampling,
    staffQueue: staff,
    reviewRequests,
    oversight: createOversight({ db, jobs }),
    idempotent,
  };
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
