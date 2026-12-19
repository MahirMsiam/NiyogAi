import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { Rubric } from '@/modules/jobs';
import type { TemplateId } from '@/modules/notify';
import type { AssessmentSubject } from '@/modules/pipeline';
import { loadPrompt, type AiConfig, type LlmPort } from '@/shared/ai';
import { withTx, type Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent } from '@/shared/jobs';
import { SYSTEM, type Band } from '@/shared/kernel';
import districts from '../../../../../seed/data/bd-districts.json';
import universities from '../../../../../seed/data/bd-universities.json';
import honorifics from '../../../../../seed/data/honorifics.json';
import { redact, type RedactedText } from '../../screening/domain/redact';
import { assessmentOutcome, stageScore } from '../domain/outcome';
import type { Stage } from '../domain/timer';
import { assessmentAttempts, assessmentResults, responses } from '../infrastructure/schema';
import { voiceOutputFor, writtenOutputFor, type AnswerSpec } from './agents/answers.schema';
import type { DeclinePausePort } from '@/modules/trust';
import type { AssessmentDeps } from './attempts';

export type ScoreDeps = AssessmentDeps & {
  llm: LlmPort;
  aiConfig: AiConfig;
  pauses: Pick<DeclinePausePort, 'gateBand'>;
};

const OUTCOMES: Record<
  Band,
  { event: 'assessment_advance' | 'assessment_to_review' | 'assessment_decline'; template: TemplateId }
> = {
  advance: { event: 'assessment_advance', template: 'assessment_advance' },
  borderline: { event: 'assessment_to_review', template: 'assessment_review' },
  decline: { event: 'assessment_decline', template: 'assessment_decline' },
};

type Scored = { id: string; criteria: { id: string; rating: 0 | 2 | 4; evidence: string[] }[] };
const MAX_TOKENS = 1500;
type Meta = {
  provider: string;
  model: string;
  promptVersion: unknown;
  aiCallId: unknown;
  inputHash: string;
  injection: boolean;
  /** Each criterion's average rating over the stage's answers, for the feedback report (FBK-02). */
  criteria: { labelBn: string; labelEn: string; rating: number }[];
};

type Asked = { id: string; rubric: Rubric };
function* criterionRatings(asked: Asked[], answers: Scored[]) {
  const sums = new Map<string, { labelBn: string; labelEn: string; total: number; n: number }>();
  for (const q of asked) {
    const given = answers.find((a) => a.id === q.id)?.criteria ?? [];
    for (const c of q.rubric.criteria) {
      const r = given.find((x) => x.id === c.id);
      if (!r) continue;
      const e = sums.get(c.id) ?? { labelBn: c.labelBn, labelEn: c.labelEn, total: 0, n: 0 };
      sums.set(c.id, { ...e, total: e.total + r.rating, n: e.n + 1 });
    }
  }
  for (const e of sums.values()) yield { labelBn: e.labelBn, labelEn: e.labelEn, rating: e.total / e.n };
}

export function assessmentScoring(deps: ScoreDeps) {
  const idOf = (e: DomainEvent) => (e.payload as { applicationId: string }).applicationId;

  /** Only an application still waiting for its score. A withdrawn or overturned one is left alone. */
  async function pending(applicationId: string): Promise<AssessmentSubject | null> {
    const app = await deps.pipeline.getForAssessment(applicationId);
    return app?.status === 'assessment_scoring' ? app : null;
  }

  async function email(tx: Tx, app: AssessmentSubject, template: TemplateId) {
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
      },
      idempotencyKey: `${template}:${app.applicationId}`,
    });
  }

  async function score(event: DomainEvent, tx: Tx): Promise<void> {
    const applicationId = idOf(event);
    const app = await pending(applicationId);
    if (!app) return;
    const rules = await deps.jobs.getConfigVersion(app.configVersionId);
    if (!rules) throw new Error('The job rules are missing');

    const attempts = await deps.db
      .select()
      .from(assessmentAttempts)
      .where(eq(assessmentAttempts.applicationId, applicationId));
    const attemptOf = (s: Stage) => attempts.find((a) => a.stage === s && a.status === 'submitted');
    const ids = attempts.map((a) => a.id);
    const saved = ids.length
      ? await deps.db.select().from(responses).where(inArray(responses.attemptId, ids))
      : [];
    const [prior] = await deps.db
      .select()
      .from(assessmentResults)
      .where(eq(assessmentResults.applicationId, applicationId));
    if (prior?.completedAt) return;
    const incomplete = prior?.reviewReason === 'incomplete' || attempts.length < 3;

    // Wait for every uploaded recording to be transcribed; AudioTranscribed brings us back.
    const a3 = attemptOf(3);
    const voiceRows = saved.filter((r) => r.attemptId === a3?.id);
    if (voiceRows.some((r) => r.audioFileId && r.status !== 'transcribed' && r.status !== 'no_speech'))
      return;

    const known = { ...app.known, email: (await deps.emailOf(app.userId)) ?? '' };
    const clean = (t: string | null) => redact(t ?? '', known, { universities, districts, honorifics }).text;

    async function rate(stage: 2 | 3) {
      const a = attemptOf(stage);
      if (!a) return { score: 0, scored: [] as Scored[], meta: null };
      // Scored by an earlier try that failed on a later stage: do not pay for the model twice.
      if (a.scoreMeta) return { score: a.score ?? 0, scored: [] as Scored[], meta: a.scoreMeta as Meta };
      const qs = (await deps.jobs.getQuestionsByIds(a.questionIds)).flatMap((q) =>
        q.kind === 'mcq' ? [] : [q],
      );
      const text = (qid: string) => {
        const r = saved.find((x) => x.attemptId === a.id && x.questionId === qid);
        return clean(stage === 2 ? (r?.answerText ?? null) : (r?.transcript ?? null)).trim() as RedactedText;
      };
      // An empty answer scores 0 without asking the model.
      const asked = qs.filter((q) => text(q.id) !== '');
      const expected = qs.map((q) => ({ id: q.id, rubric: q.rubric }));
      if (asked.length === 0) return { score: stageScore(expected, []), scored: [] as Scored[], meta: null };
      const tag = stage === 2 ? 'answer' : 'transcript';
      const specs: AnswerSpec[] = asked.map((q) => ({
        id: q.id,
        criterionIds: q.rubric.criteria.map((c) => c.id),
        answer: text(q.id),
      }));
      const rubricOf = (r: Rubric) =>
        r.criteria.map((c) => ({ id: c.id, label: c.labelEn, descriptors: c.descriptors }));
      // Names and contact details are redacted; integrity flags are never part of the input.
      const input = JSON.stringify({
        [stage === 2 ? 'scenarios' : 'questions']: asked.map((q) => ({
          id: q.id,
          prompt: q.textEn,
          rubric: rubricOf(q.rubric),
          [tag]: `<${tag}>\n${text(q.id)}\n</${tag}>`,
        })),
      });
      const purpose = stage === 2 ? 'written.score' : 'voice.score';
      const result = await deps.llm.complete({
        purpose,
        prompt: loadPrompt(purpose, 1),
        input,
        schema: stage === 2 ? writtenOutputFor(specs) : voiceOutputFor(specs),
        maxTokens: MAX_TOKENS,
        correlationId: event.correlationId,
        jobId: event.id,
      });
      if (!result.ok) throw result.error;
      const { value, provider, model, promptVersion, aiCallId } = result.value;
      const meta: Meta = {
        provider,
        model,
        promptVersion,
        aiCallId,
        inputHash: createHash('sha256').update(input).digest('hex'),
        injection: value.instructionLikeContentDetected,
        criteria: [...criterionRatings(asked, value.answers as Scored[])],
      };
      const score = stageScore(expected, value.answers);
      // Saved now, outside the job's transaction, which a later failure rolls back.
      await deps.db
        .update(assessmentAttempts)
        .set({ score, scoreMeta: meta })
        .where(eq(assessmentAttempts.id, a.id));
      for (const s of value.answers as Scored[])
        await deps.db
          .update(responses)
          .set({ evidence: s.criteria })
          .where(and(eq(responses.attemptId, a.id), eq(responses.questionId, s.id)));
      return { score, scored: value.answers as Scored[], meta };
    }

    let written, voice;
    try {
      written = await rate(2);
      voice = await rate(3);
    } catch (e) {
      const retryAt = (e as { code?: string; details?: { retryAt?: Date } }).details?.retryAt;
      if ((e as { code?: string }).code !== 'quota_deferred' || !retryAt) throw e;
      // A new event: this one is marked processed when we return.
      await deps.publisher.publish(
        tx,
        makeEvent('AssessmentScoringDeferred', SYSTEM, { applicationId }, deps.clock),
        { startAfter: retryAt },
      );
      return;
    }

    const shadow =
      deps.aiConfig.shadow['written.score'] === true || deps.aiConfig.shadow['voice.score'] === true;
    const outcome = assessmentOutcome({
      scores: { 1: attemptOf(1)?.score ?? 0, 2: written.score, 3: voice.score },
      weights: rules.stageWeights,
      thresholds: rules.assessmentThresholds,
      incomplete,
      shadow,
    });
    // Slow work is done. Two events for one application (several recordings finish together) can both get
    // here; the first to take the lock decides, and the other finds it no longer waiting and stops.
    if ((await deps.pipeline.lockStatus(tx, applicationId)) !== 'assessment_scoring') return;
    // Slow work is done: from here on, everything is written on `tx`.
    // While declines are paused, an automatic decline goes to a person instead (DEC-07).
    const gated = await deps.pauses.gateBand(tx, app.jobPostingId, 'assessment', outcome.band);
    if (gated.held) {
      outcome.band = gated.band;
      outcome.reviewReason = 'decline_paused';
    }
    const { event: move, template } = OUTCOMES[outcome.band];
    for (const [stage, r] of [
      [2, written],
      [3, voice],
    ] as const) {
      const a = attemptOf(stage);
      if (!a) continue;
      await tx
        .update(assessmentAttempts)
        .set({ score: r.score, scoreMeta: r.meta })
        .where(eq(assessmentAttempts.id, a.id));
      for (const s of r.scored)
        await tx
          .update(responses)
          .set({ evidence: s.criteria })
          .where(and(eq(responses.attemptId, a.id), eq(responses.questionId, s.id)));
    }
    const row = {
      combined: outcome.combined,
      aiBand: outcome.aiBand,
      band: outcome.band,
      reviewReason: outcome.reviewReason,
      completedAt: deps.clock.now(),
    };
    await tx
      .insert(assessmentResults)
      .values({ applicationId, ...row })
      .onConflictDoUpdate({ target: assessmentResults.applicationId, set: row });
    await email(tx, app, template);
    // A shadow or forced-review result is not a person overriding the AI, so the decision carries no AI band.
    const ownBand = outcome.reviewReason === null || outcome.reviewReason === 'borderline';
    const r = await deps.pipeline.transitionInTx(tx, {
      applicationId,
      event: move,
      actor: SYSTEM,
      decision: {
        stage: 'assessment',
        outcome: outcome.band,
        aiBand: ownBand && !shadow ? (outcome.aiBand ?? undefined) : undefined,
      },
    });
    // Throwing rolls back the email and result too, e.g. when the candidate has just withdrawn.
    if (!r.ok) throw r.error;
    await deps.audit.append(tx, {
      actor: { type: 'ai', id: null },
      action: 'assessment.scored',
      entityType: 'application',
      entityId: applicationId,
      data: {
        band: outcome.band,
        aiBand: outcome.aiBand,
        combined: outcome.combined,
        reviewReason: outcome.reviewReason,
        stages: { 1: attemptOf(1)?.score ?? 0, 2: written.score, 3: voice.score },
        injectionFlag: !!(written.meta?.injection || voice.meta?.injection),
      },
    });
  }

  /** After the last retry a person takes over: never a decline (04 §A1). */
  async function giveUp(event: DomainEvent): Promise<void> {
    const applicationId = idOf(event);
    const app = await pending(applicationId);
    if (!app) return;
    await withTx(deps.db, async (tx) => {
      const row = {
        band: 'borderline' as const,
        reviewReason: 'ai_unavailable' as const,
        completedAt: deps.clock.now(),
      };
      await tx
        .insert(assessmentResults)
        .values({ applicationId, ...row })
        .onConflictDoUpdate({ target: assessmentResults.applicationId, set: row });
      await email(tx, app, 'assessment_review');
      const r = await deps.pipeline.transitionInTx(tx, {
        applicationId,
        event: 'assessment_to_review',
        actor: SYSTEM,
      });
      if (!r.ok) throw r.error;
    });
  }

  return { score, giveUp };
}
