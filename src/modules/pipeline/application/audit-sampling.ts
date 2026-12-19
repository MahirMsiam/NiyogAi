import { and, asc, desc, eq, gte, isNotNull, isNull, lt, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import type { EventPublisher, JobsRuntime } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Band, type Clock, type Result } from '@/shared/kernel';
import { dhakaDayRange, pickSample, previousDhakaDay } from '../domain/audit-sample';
import { applications, auditSamples, decisions } from '../infrastructure/schema';
import { lockStatus } from './queries';
import { candidateCode, isUuid, type ScreeningReader } from './staff-queue';
import { transitionInTx } from './transition';
import { NO_GUARDS } from './guards';

export type AuditStage = 'screening' | 'assessment';
/** Called inside the review transaction with every reviewed sample of the job and stage. */
export type AuditReviewedHook = (
  tx: Tx,
  p: { jobPostingId: string; stage: AuditStage; samples: { agree: boolean; reviewedAt: Date }[] },
) => Promise<void>;

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  screening: ScreeningReader;
  onReviewed: AuditReviewedHook;
};

export type AuditQueueItem = {
  sampleId: string;
  candidateCode: string;
  stage: AuditStage;
  outcome: 'advance' | 'decline';
  sampleDay: string;
};

/** Blind: a code, the AI's decision and the redacted evidence. No name, contact, university, district or gender. */
export type AuditSampleView = AuditQueueItem & {
  aiBand: string | null;
  fitScore: number | null;
  redactedCv: string | null;
  canReinstate: boolean;
};

const REVIEWERS = ['hr_recruiter', 'hr_admin'] as const;
const reviewInput = z.object({
  agree: z.boolean(),
  reason: z.string().max(2000),
  reinstate: z.boolean().optional(),
});
export type AuditReview = z.infer<typeof reviewInput>;

function reviewer(user: SessionUser): Result<SessionUser> {
  const staff = requireStaff(user);
  return staff.ok ? requireRole(staff.value, REVIEWERS) : staff;
}
const notFound = () => err(new DomainError('not_found', 'Sample not found'));

export function createAuditSampling(deps: Deps) {
  /** Draws ~5% of the day's automatic advance/decline decisions per job and stage. Returns how many were added. */
  async function drawIn(tx: Tx, day: string): Promise<number> {
    const range = dhakaDayRange(day);
    if (!range) throw new DomainError('validation_failed', 'day must be YYYY-MM-DD');
    const rows = await tx
      .select({ id: decisions.id, stage: decisions.stage, jobPostingId: applications.jobPostingId })
      .from(decisions)
      .innerJoin(applications, eq(applications.id, decisions.applicationId))
      .where(
        and(
          eq(decisions.actorType, 'system'),
          inArray(decisions.outcome, ['advance', 'decline']),
          inArray(decisions.stage, ['screening', 'assessment']),
          gte(decisions.decidedAt, range.start),
          lt(decisions.decidedAt, range.end),
        ),
      );
    const groups = new Map<string, { jobPostingId: string; stage: AuditStage; ids: string[] }>();
    for (const r of rows) {
      const key = `${r.jobPostingId}:${r.stage}`;
      const g = groups.get(key) ?? { jobPostingId: r.jobPostingId, stage: r.stage as AuditStage, ids: [] };
      g.ids.push(r.id);
      groups.set(key, g);
    }
    let added = 0;
    for (const [key, g] of groups) {
      const picked = pickSample(g.ids, `${day}:${key}`);
      if (picked.length === 0) continue;
      const inserted = await tx
        .insert(auditSamples)
        .values(
          picked.map((decisionId) => ({
            decisionId,
            jobPostingId: g.jobPostingId,
            stage: g.stage,
            sampleDay: day,
            drawnAt: deps.clock.now(),
          })),
        )
        .onConflictDoNothing({ target: auditSamples.decisionId })
        .returning({ id: auditSamples.id });
      added += inserted.length;
    }
    if (added > 0)
      await deps.audit.append(tx, {
        actor: SYSTEM,
        action: 'audit_sample.drawn',
        entityType: 'audit_sample_day',
        entityId: day,
        data: { count: added },
      });
    return added;
  }

  const draw = (day: string) => withTx(deps.db, (tx) => drawIn(tx, day));

  /** One cron tick per day at 00:15 Dhaka, drawing the day before. Idempotent, so a retry adds nothing. */
  function register(runtime: Pick<JobsRuntime, 'registerCron'>): void {
    runtime.registerCron('pipeline.audit-sample', '15 0 * * *', 'Asia/Dhaka', async (firedAt, tx) => {
      await drawIn(tx, previousDhakaDay(firedAt));
    });
  }

  async function listPending(user: SessionUser): Promise<Result<AuditQueueItem[]>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    const rows = await deps.db
      .select({
        id: auditSamples.id,
        applicationId: decisions.applicationId,
        stage: auditSamples.stage,
        outcome: decisions.outcome,
        sampleDay: auditSamples.sampleDay,
      })
      .from(auditSamples)
      .innerJoin(decisions, eq(decisions.id, auditSamples.decisionId))
      .where(isNull(auditSamples.reviewedAt))
      .orderBy(asc(auditSamples.drawnAt), asc(auditSamples.id))
      .limit(100);
    return ok(rows.map(toItem));
  }

  const toItem = (r: {
    id: string;
    applicationId: string;
    stage: string;
    outcome: string;
    sampleDay: string;
  }): AuditQueueItem => ({
    sampleId: r.id,
    candidateCode: candidateCode(r.applicationId),
    stage: r.stage as AuditStage,
    outcome: r.outcome as 'advance' | 'decline',
    sampleDay: r.sampleDay,
  });

  async function getSample(user: SessionUser, sampleId: string): Promise<Result<AuditSampleView>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    if (!isUuid(sampleId)) return notFound();
    const [r] = await deps.db
      .select({
        id: auditSamples.id,
        applicationId: decisions.applicationId,
        stage: auditSamples.stage,
        outcome: decisions.outcome,
        aiBand: decisions.aiBand,
        sampleDay: auditSamples.sampleDay,
      })
      .from(auditSamples)
      .innerJoin(decisions, eq(decisions.id, auditSamples.decisionId))
      .where(and(eq(auditSamples.id, sampleId), isNull(auditSamples.reviewedAt)));
    if (!r) return notFound();
    // The assessment's own evidence screen belongs to the assessment module; here only its band is shown.
    const s = r.stage === 'screening' ? await deps.screening(r.applicationId) : null;
    return ok({
      ...toItem(r),
      aiBand: r.aiBand,
      fitScore: s?.fitScore ?? null,
      redactedCv: s?.redactedText ?? null,
      canReinstate: r.outcome === 'decline',
    });
  }

  async function review(user: SessionUser, sampleId: string, input: AuditReview): Promise<Result<void>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    if (!isUuid(sampleId)) return notFound();
    const parsed = reviewInput.safeParse(input);
    if (!parsed.success) return err(new DomainError('validation_failed', 'Invalid review'));
    const { agree, reinstate } = parsed.data;
    const reason = parsed.data.reason.trim();
    if (!agree && reason.length < 10)
      return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));
    const actor = { type: 'human' as const, id: user.id };

    try {
      return await withTx(deps.db, async (tx) => {
        // Lock the application first, like every other path, so two overlapping actions cannot deadlock.
        const [peek] = await tx
          .select({ applicationId: decisions.applicationId })
          .from(auditSamples)
          .innerJoin(decisions, eq(decisions.id, auditSamples.decisionId))
          .where(eq(auditSamples.id, sampleId));
        if (!peek) return notFound();
        const status = await lockStatus(tx, peek.applicationId);
        const [sample] = await tx
          .select()
          .from(auditSamples)
          .where(eq(auditSamples.id, sampleId))
          .for('update');
        if (!sample) return notFound();
        const [d] = await tx
          .select({ outcome: decisions.outcome, aiBand: decisions.aiBand })
          .from(decisions)
          .where(eq(decisions.id, sample.decisionId));
        const s = { ...sample, applicationId: peek.applicationId, outcome: d!.outcome, aiBand: d!.aiBand };
        if (s.reviewedAt) return err(new DomainError('conflict', 'This sample was already reviewed'));
        // Reinstating only makes sense for a decline; for an advance the flag is ignored and no status changes.
        const reinstated = !agree && reinstate === true && s.outcome === 'decline';
        if (reinstated) {
          // Only the application's latest decision can be overturned, and only while it is still declined.
          const [latest] = await tx
            .select({ id: decisions.id })
            .from(decisions)
            .where(eq(decisions.applicationId, s.applicationId))
            .orderBy(desc(decisions.decidedAt), desc(decisions.id))
            .limit(1);
          if (status !== 'declined' || latest?.id !== s.decisionId)
            return err(
              new DomainError(
                'conflict',
                'This decision was superseded; review it again without reinstating',
              ),
            );
        }
        const now = deps.clock.now();
        await tx
          .update(auditSamples)
          .set({ reviewedBy: user.id, reviewedAt: now, agree, reason: reason || null, reinstated })
          .where(eq(auditSamples.id, sampleId));
        await deps.audit.append(tx, {
          actor,
          action: 'audit_sample.reviewed',
          entityType: 'audit_sample',
          entityId: sampleId,
          data: { decisionId: s.decisionId, stage: s.stage, agree, reinstated },
        });
        const reviewed = await tx
          .select({ agree: auditSamples.agree, reviewedAt: auditSamples.reviewedAt })
          .from(auditSamples)
          .where(
            and(
              eq(auditSamples.jobPostingId, s.jobPostingId),
              eq(auditSamples.stage, s.stage),
              isNotNull(auditSamples.reviewedAt),
            ),
          );
        await deps.onReviewed(tx, {
          jobPostingId: s.jobPostingId,
          stage: s.stage as AuditStage,
          samples: reviewed.map((x) => ({ agree: x.agree === true, reviewedAt: x.reviewedAt! })),
        });
        if (reinstated) {
          const r = await transitionInTx({ ...deps, guards: NO_GUARDS }, tx, {
            applicationId: s.applicationId,
            event: s.stage === 'screening' ? 'overturn_screening_decline' : 'overturn_assessment_decline',
            actor,
            reason,
            decision: {
              stage: s.stage as AuditStage,
              outcome: 'advance',
              aiBand: (s.aiBand as Band | null) ?? undefined,
            },
          });
          if (!r.ok) throw r.error;
        }
        return ok(undefined);
      });
    } catch (e) {
      if (e instanceof DomainError) return err(e);
      throw e;
    }
  }

  return { draw, drawIn, register, listPending, getSample, review };
}

export type AuditSampling = ReturnType<typeof createAuditSampling>;
