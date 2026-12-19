import { and, desc, eq } from 'drizzle-orm';
import type { Jobs } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import type { Pipeline } from '@/modules/pipeline';
import { loadPrompt, type LlmPort } from '@/shared/ai';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import type { DomainEvent } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Locale, type Result } from '@/shared/kernel';
import { assessmentAttempts } from '../../assessment/infrastructure/schema';
import { screenings } from '../../screening/infrastructure/schema';
import { leaksBank } from '../domain/leak-check';
import { templateReport, type CriterionResult, type FeedbackReport } from '../domain/template-report';
import { feedbackReports, type FeedbackStage } from '../infrastructure/schema';
import { feedbackOutputFor } from './agents/feedback.schema';

export type FeedbackDeps = {
  db: Db;
  audit: AuditWriter;
  notify: Notify;
  jobs: Pick<Jobs, 'getConfigVersion' | 'getJobSchedule' | 'getQuestions'>;
  pipeline: Pick<Pipeline, 'getForAssessment' | 'lockStatus'>;
  llm: LlmPort;
  emailOf: (userId: string) => Promise<string | null>;
  appUrl: string;
};

/** Which decline events end which stage. */
const STAGE_OF: Record<string, FeedbackStage> = {
  screen_decline: 'screening',
  review_decline: 'screening',
  assessment_decline: 'assessment',
  review_assessment_decline: 'assessment',
};

const MAX_ATTEMPTS = 2;
const MAX_TOPICS = 3;
const KINDS = ['mcq', 'scenario', 'voice'] as const;

const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];

const bandOf = (rating: number): CriterionResult['ratingBand'] =>
  rating >= 3 ? 'strong' : rating >= 2 ? 'ok' : 'weak';

type Labelled = { id?: string; labelBn: string; labelEn: string; rating: number };

export function feedbackService(deps: FeedbackDeps) {
  /**
   * Rubric areas with a band each. Never the model's reasons, which can quote answers or questions.
   * Level 1 reads the screening rubric; Level 2 reads `score_meta.criteria` when the scorer wrote any.
   */
  async function criteriaFor(
    applicationId: string,
    stage: FeedbackStage,
    configVersionId: string,
    locale: Locale,
  ): Promise<CriterionResult[]> {
    const label = (c: { labelBn: string; labelEn: string }) => (locale === 'bn' ? c.labelBn : c.labelEn);
    let rows: Labelled[] = [];
    if (stage === 'screening') {
      const [s] = await deps.db
        .select({ reasons: screenings.reasons })
        .from(screenings)
        .where(eq(screenings.applicationId, applicationId));
      const rated = (Array.isArray(s?.reasons) ? s.reasons : []) as { id: string; rating: number }[];
      const rules = await deps.jobs.getConfigVersion(configVersionId);
      rows = (rules?.screeningRubric.criteria ?? []).flatMap((c) => {
        const r = rated.find((x) => x.id === c.id);
        return r ? [{ ...c, rating: r.rating }] : [];
      });
    } else {
      const attempts = await deps.db
        .select({ meta: assessmentAttempts.scoreMeta })
        .from(assessmentAttempts)
        .where(eq(assessmentAttempts.applicationId, applicationId));
      rows = attempts.flatMap((a) => {
        const list = (a.meta as { criteria?: unknown } | null)?.criteria;
        return (Array.isArray(list) ? list : []).filter(
          (c): c is Labelled =>
            typeof c?.labelBn === 'string' && typeof c?.labelEn === 'string' && typeof c?.rating === 'number',
        );
      });
    }
    return rows.map((c) => ({ label: label(c), ratingBand: bandOf(c.rating) }));
  }

  async function bankTexts(jobPostingId: string): Promise<string[]> {
    const lists = await Promise.all(KINDS.map((k) => deps.jobs.getQuestions(jobPostingId, k)));
    return lists.flat().flatMap(strings);
  }

  /** The AI report, or the template when it fails twice or leaks the bank. */
  async function write(
    event: DomainEvent | null,
    app: { jobPostingId: string },
    stage: FeedbackStage,
    language: Locale,
    criteria: CriterionResult[],
  ): Promise<FeedbackReport> {
    const practiceTopics = criteria
      .filter((c) => c.ratingBand === 'weak')
      .map((c) => c.label)
      .slice(0, MAX_TOPICS);
    const fallback = () => templateReport({ language, criteria, practiceTopics });
    if (!event) return fallback();
    // No question text, answers, reasons or numeric scores: bands and labels only (04 §A4).
    const input = JSON.stringify({
      stage,
      criteriaResults: criteria.map(({ label, ratingBand }) => ({ label, ratingBand })),
      candidateLocale: language,
      practiceTopics,
    });
    const bank = await bankTexts(app.jobPostingId);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const r = await deps.llm.complete({
        purpose: 'feedback.write',
        prompt: loadPrompt('feedback.write', 1),
        input,
        schema: feedbackOutputFor(language),
        maxTokens: 600,
        correlationId: event.correlationId,
        jobId: event.id,
      });
      if (!r.ok) break;
      const report: FeedbackReport = { ...r.value.value, source: 'ai' };
      if (!leaksBank(report, bank)) return report;
    }
    return fallback();
  }

  /** Stores the report and tells the candidate; nothing happens if one exists or the decline was overturned. */
  async function store(
    tx: Tx,
    app: { applicationId: string; userId: string; jobPostingId: string; locale: Locale },
    stage: FeedbackStage,
    report: FeedbackReport,
  ): Promise<void> {
    if ((await deps.pipeline.lockStatus(tx, app.applicationId)) !== 'declined') return;
    const [row] = await tx
      .insert(feedbackReports)
      .values({ applicationId: app.applicationId, stage, report, source: report.source })
      .onConflictDoNothing()
      .returning({ id: feedbackReports.id });
    if (!row) return;
    const to = await deps.emailOf(app.userId);
    const job = await deps.jobs.getJobSchedule(app.jobPostingId);
    if (to && job) {
      await deps.notify.enqueueEmail(tx, {
        to,
        template: 'feedback_ready',
        locale: app.locale,
        data: {
          jobTitle: app.locale === 'bn' ? job.titleBn : job.titleEn,
          portalUrl: `${deps.appUrl}/${app.locale}/me/feedback/${app.applicationId}`,
        },
        idempotencyKey: `feedback_ready:${app.applicationId}:${stage}`,
      });
    }
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'feedback.created',
      entityType: 'application',
      entityId: app.applicationId,
      data: { stage, source: report.source },
    });
  }

  const target = (e: DomainEvent) => {
    const p = e.payload as { applicationId: string; to?: string; event?: string };
    const stage = p.event ? STAGE_OF[p.event] : undefined;
    return p.to === 'declined' && stage ? { applicationId: p.applicationId, stage } : null;
  };

  async function load(applicationId: string, stage: FeedbackStage) {
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (app?.status !== 'declined') return null; // overturned or withdrawn before this job ran
    const [existing] = await deps.db
      .select({ id: feedbackReports.id })
      .from(feedbackReports)
      .where(and(eq(feedbackReports.applicationId, applicationId), eq(feedbackReports.stage, stage)));
    return existing ? null : app;
  }

  /** Slow work (the AI call) first; the write and email go on `tx` last. */
  async function onDeclined(event: DomainEvent, tx: Tx): Promise<void> {
    const t = target(event);
    const app = t && (await load(t.applicationId, t.stage));
    if (!t || !app) return;
    const criteria = await criteriaFor(t.applicationId, t.stage, app.configVersionId, app.locale);
    await store(tx, app, t.stage, await write(event, app, t.stage, app.locale, criteria));
  }

  /** After the last retry the candidate still gets a report: the template (04 §A4). */
  async function giveUp(event: DomainEvent): Promise<void> {
    const t = target(event);
    const app = t && (await load(t.applicationId, t.stage));
    if (!t || !app) return;
    const criteria = await criteriaFor(t.applicationId, t.stage, app.configVersionId, app.locale);
    const report = await write(null, app, t.stage, app.locale, criteria);
    await withTx(deps.db, (tx) => store(tx, app, t.stage, report));
  }

  /** The newest report, only for the candidate who owns the application. */
  async function getForUser(
    userId: string,
    applicationId: string,
  ): Promise<Result<{ stage: FeedbackStage; report: FeedbackReport; createdAt: Date }>> {
    const app = await deps.pipeline.getForAssessment(applicationId);
    const notFound = err(new DomainError('not_found', 'Feedback not found'));
    if (!app || app.userId !== userId) return notFound;
    const [row] = await deps.db
      .select()
      .from(feedbackReports)
      .where(eq(feedbackReports.applicationId, applicationId))
      .orderBy(desc(feedbackReports.createdAt))
      .limit(1);
    return row ? ok({ stage: row.stage, report: row.report, createdAt: row.createdAt }) : notFound;
  }

  return { onDeclined, giveUp, getForUser };
}
