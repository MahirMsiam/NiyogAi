import { createHash } from 'node:crypto';
import type { Jobs } from '@/modules/jobs';
import type { Notify, TemplateId } from '@/modules/notify';
import type { DeclinePausePort } from '@/modules/trust';
import type { Pipeline, ScreeningSubject, TransitionCommand } from '@/modules/pipeline';
import { loadPrompt, type AiConfig, type LlmPort } from '@/shared/ai';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent, type EventPublisher } from '@/shared/jobs';
import { SYSTEM, type Actor, type Band, type Clock } from '@/shared/kernel';
import type { FileStore } from '@/shared/storage';
import districts from '../../../../../seed/data/bd-districts.json';
import universities from '../../../../../seed/data/bd-universities.json';
import honorifics from '../../../../../seed/data/honorifics.json';
import { bandFor } from '../domain/band';
import { checkEligibility } from '../domain/eligibility';
import { detectInjection } from '../domain/injection';
import { redact, type RedactedText } from '../domain/redact';
import { computeFitScore } from '../domain/score';
import { screenings } from '../infrastructure/schema';
import { screeningOutputFor } from './agents/screening.schema';
import { extractText } from './extract-text';

export type ScreenDeps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getConfigVersion' | 'getJobSchedule'>;
  pipeline: Pick<Pipeline, 'getForScreening' | 'transition' | 'transitionInTx'>;
  files: FileStore;
  pauses: Pick<DeclinePausePort, 'gateBand'>;
  llm: LlmPort;
  aiConfig: AiConfig;
  emailOf: (userId: string) => Promise<string | null>;
  appUrl: string;
};

const MAX_CV_CHARS = 12_000;
const DAY_MS = 86_400_000;

type Row = Omit<typeof screenings.$inferInsert, 'applicationId'>;
const EMPTY: Row = {
  redactedText: null,
  profile: null,
  eligibility: null,
  fitScore: null,
  reasons: null,
  aiBand: null,
  band: null,
  reviewReason: null,
  injectionFlag: false,
  model: null,
  provider: null,
  promptVersion: null,
  inputHash: null,
  aiCallId: null,
  completedAt: null,
};

type Outcome = {
  event: 'screen_advance' | 'screen_to_review' | 'screen_decline';
  template: 'screening_advance' | 'screening_review' | 'screening_decline';
};
const OUTCOMES: Record<Band, Outcome> = {
  advance: { event: 'screen_advance', template: 'screening_advance' },
  borderline: { event: 'screen_to_review', template: 'screening_review' },
  decline: { event: 'screen_decline', template: 'screening_decline' },
};

export const date = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'Asia/Dhaka',
    dateStyle: 'long',
  }).format(d);

export function screening(deps: ScreenDeps) {
  const save = (db: Db | Tx, applicationId: string, row: Partial<Row>) =>
    db
      .insert(screenings)
      .values({ applicationId, ...row })
      .onConflictDoUpdate({ target: screenings.applicationId, set: row });

  /** Sends the candidate an email in their language about their application. */
  async function email(
    tx: Tx,
    app: ScreeningSubject,
    template: TemplateId,
    key: string,
    data: Record<string, string> = {},
  ) {
    const to = await deps.emailOf(app.userId);
    const job = await deps.jobs.getJobSchedule(app.jobPostingId);
    if (!to || !job) return;
    await deps.notify.enqueueEmail(tx, {
      to,
      template,
      locale: app.locale,
      data: {
        jobTitle: app.locale === 'bn' ? job.titleBn : job.titleEn,
        portalUrl: `${deps.appUrl}/${app.locale}/me/applications`,
        ...data,
      },
      idempotencyKey: key,
    });
  }

  async function move(tx: Tx, cmd: TransitionCommand) {
    const r = await deps.pipeline.transitionInTx(tx, cmd);
    // Throwing rolls back the email and result too, e.g. when the candidate has just withdrawn.
    if (!r.ok) throw r.error;
  }

  async function finish(
    tx: Tx,
    app: ScreeningSubject,
    o: { band: Band; row: Partial<Row>; actor: Actor; aiBand?: Band; windowDays: number },
  ) {
    // While automatic declines are paused for this job, a would-be decline waits for a person instead.
    const gated = await deps.pauses.gateBand(tx, app.jobPostingId, 'screening', o.band);
    const { event, template } = OUTCOMES[gated.band];
    const completedAt = deps.clock.now();
    await save(tx, app.applicationId, {
      ...o.row,
      band: gated.band,
      ...(gated.held && { reviewReason: 'decline_paused' as const }),
      completedAt,
    });
    // The assessment itself arrives with Plan 2; the window comes from the job's rules.
    const deadline = date(new Date(completedAt.getTime() + o.windowDays * DAY_MS), app.locale);
    await email(tx, app, template, `${template}:${app.applicationId}`, { deadline });
    await move(tx, {
      applicationId: app.applicationId,
      event,
      actor: SYSTEM,
      // A held decline is not an AI decision, so it carries no AI band (like shadow mode).
      decision: { stage: 'screening', outcome: gated.band, aiBand: gated.held ? undefined : o.aiBand },
    });
    await deps.audit.append(tx, {
      actor: o.actor,
      action: 'screening.scored',
      entityType: 'application',
      entityId: app.applicationId,
      data: {
        band: gated.band,
        ...(gated.held && { held: 'decline_paused' }),
        aiBand: o.row.aiBand ?? null,
        fitScore: o.row.fitScore ?? null,
        injectionFlag: o.row.injectionFlag ?? false,
      },
    });
  }

  /** Moves a new application into screening and commits, so a retry or dead letter finds it there. */
  async function claim(applicationId: string): Promise<ScreeningSubject | null> {
    const app = await deps.pipeline.getForScreening(applicationId);
    if (!app) return null;
    if (app.status === 'submitted') {
      const r = await deps.pipeline.transition({
        applicationId,
        event: 'start_screening',
        actor: SYSTEM,
      });
      if (!r.ok) throw r.error;
      return { ...app, status: r.value.status, version: r.value.version };
    }
    return app.status === 'screening' ? app : null;
  }

  const applies = (e: DomainEvent) =>
    e.type !== 'ApplicationTransitioned' || (e.payload as { event?: string }).event === 'cv_reuploaded';
  const idOf = (e: DomainEvent) => (e.payload as { applicationId: string }).applicationId;

  /** Level 1. Nothing is written on `tx` until the slow work (parsing, the AI call) is done. */
  async function screen(event: DomainEvent, tx: Tx): Promise<void> {
    if (!applies(event)) return;
    const applicationId = idOf(event);
    const app = await claim(applicationId);
    if (!app) return;

    const job = await deps.jobs.getJobSchedule(app.jobPostingId);
    const rules = await deps.jobs.getConfigVersion(app.configVersionId);
    if (!job || !rules) throw new Error('The job or its rules are missing');

    const file = app.cvFileId ? await deps.files.get(app.cvFileId) : null;
    const extracted = file ? await extractText(file) : null;
    if (!extracted?.ok) {
      await move(tx, { applicationId, event: 'text_missing', actor: SYSTEM });
      await email(tx, app, 'needs_text_cv', `needs_text_cv:${applicationId}:${app.version}`, {
        deadline: date(job.closesAt, app.locale),
      });
      return;
    }

    const eligibility = checkEligibility(app.answers, rules.eligibility, job.closesAt);
    const { text } = redact(
      extracted.text,
      { ...app.known, email: (await deps.emailOf(app.userId)) ?? '' },
      { universities, districts, honorifics },
    );
    const { dateOfBirth: _unused, ...profile } = app.answers;
    const base: Row = {
      ...EMPTY,
      redactedText: text,
      profile,
      eligibility,
      injectionFlag: detectInjection(extracted.text),
    };
    // Committed now, so HR still has a blind CV to read if the AI never answers.
    await save(deps.db, applicationId, base);

    const windowDays = rules.assessmentWindowDays;
    if (!eligibility.eligible) {
      return finish(tx, app, { band: 'decline', row: base, actor: SYSTEM, windowDays });
    }

    const cut = text.length > MAX_CV_CHARS ? text.lastIndexOf('\n', MAX_CV_CHARS) : text.length;
    const cv = text.slice(0, cut > 0 ? cut : MAX_CV_CHARS) as RedactedText;
    const { criteria } = rules.screeningRubric;
    const input = JSON.stringify({
      jobTitle: job.titleEn,
      rubric: criteria.map((c) => ({ id: c.id, label: c.labelEn, descriptors: c.descriptors })),
      redactedCv: `<cv>\n${cv}\n</cv>`,
    });
    const result = await deps.llm.complete({
      purpose: 'screening.fit',
      prompt: loadPrompt('screening.fit', 1),
      input,
      schema: screeningOutputFor(
        criteria.map((c) => c.id),
        cv,
      ),
      maxTokens: 700,
      correlationId: event.correlationId,
      jobId: event.id,
    });
    if (!result.ok) {
      if (result.error.code !== 'quota_deferred') throw result.error;
      // A new event: this one is marked processed when we return.
      await deps.publisher.publish(
        tx,
        makeEvent('ScreeningDeferred', SYSTEM, { applicationId }, deps.clock),
        { startAfter: result.error.details!.retryAt as Date },
      );
      return;
    }

    const { value, provider, model, promptVersion, aiCallId } = result.value;
    const fitScore = computeFitScore(value.criteria, rules.screeningRubric);
    const aiBand = bandFor(fitScore, rules.screeningThresholds);
    // ADR-006: until the purpose passes its evaluation gate, a person decides every AI result.
    const shadow = deps.aiConfig.shadow['screening.fit'] === true;
    const band = shadow ? 'borderline' : aiBand;
    await finish(tx, app, {
      band,
      windowDays,
      actor: { type: 'ai', id: null },
      // A shadow result is not a person overriding the AI, so the decision carries no AI band.
      aiBand: shadow ? undefined : aiBand,
      row: {
        ...base,
        injectionFlag: base.injectionFlag || value.instructionLikeContentDetected,
        fitScore,
        reasons: value.criteria,
        aiBand,
        reviewReason: band !== 'borderline' ? null : aiBand === 'borderline' ? 'borderline' : 'shadow_mode',
        provider,
        model,
        promptVersion,
        inputHash: createHash('sha256').update(input).digest('hex'),
        aiCallId,
      },
    });
  }

  /** After the last retry a person takes over: never a decline (04 §A1). */
  async function giveUp(event: DomainEvent): Promise<void> {
    if (!applies(event)) return;
    const applicationId = idOf(event);
    const app = await claim(applicationId);
    if (!app) return;
    await withTx(deps.db, async (tx) => {
      await save(tx, applicationId, {
        reviewReason: 'ai_unavailable',
        completedAt: deps.clock.now(),
      });
      await email(tx, app, 'screening_review', `screening_review:${applicationId}`);
      await move(tx, { applicationId, event: 'screen_to_review', actor: SYSTEM });
    });
  }

  return { screen, giveUp };
}
