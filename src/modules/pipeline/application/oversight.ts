import { and, count, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Db } from '@/shared/db/client';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { applications, auditSamples, decisions, reviewRequests } from '../infrastructure/schema';
import { candidateCode, decode, encode, isUuid } from './staff-queue';

const STAGES = ['screening', 'assessment'] as const;
type Stage = (typeof STAGES)[number];
type Outcome = 'advance' | 'decline';

export type OversightStats = {
  agreement: { stage: Stage; drawn: number; reviewed: number; agreed: number }[];
  overrides: number;
  reviews: { open: number; upheld: number; overturned: number };
};
export type OverrideItem = {
  id: string;
  candidateCode: string;
  jobTitleBn: string;
  jobTitleEn: string;
  stage: Stage;
  aiBand: Outcome;
  outcome: Outcome;
  reason: string;
  decidedAt: Date;
};

const filters = z.object({
  jobId: z.uuid().optional(),
  stage: z.enum(STAGES).optional(),
  outcome: z.enum(['advance', 'decline']).optional(),
  cursor: z.string().optional(),
});
export type OverrideFilter = z.infer<typeof filters> & { limit?: number };

const PAGE = 25;
const MAX_LIMIT = 100;
// The count and the list share this, so the dashboard figure matches the list.
const isListedOverride = and(eq(decisions.isOverride, true), inArray(decisions.stage, [...STAGES]));

function allow(user: SessionUser, roles: readonly ('hr_recruiter' | 'hr_admin')[]): Result<SessionUser> {
  const staff = requireStaff(user);
  return staff.ok ? requireRole(staff.value, roles) : staff;
}

export function createOversight(deps: { db: Db; jobs: Pick<Jobs, 'getJobTitles'> }) {
  async function stats(user: SessionUser, jobId: string): Promise<Result<OversightStats>> {
    const allowed = allow(user, ['hr_recruiter', 'hr_admin']);
    if (!allowed.ok) return allowed;
    if (!isUuid(jobId) || !(await deps.jobs.getJobTitles([jobId])).has(jobId))
      return err(new DomainError('not_found', 'Job not found'));
    const forJob = eq(applications.jobPostingId, jobId);

    // The whole job, as the agreement pause counts it: eligibility declines are in too.
    const samples = await deps.db
      .select({
        stage: auditSamples.stage,
        drawn: count(),
        reviewed: count(auditSamples.reviewedAt),
        agreed: sql<number>`count(*) filter (where ${auditSamples.agree})`.mapWith(Number),
      })
      .from(auditSamples)
      .where(eq(auditSamples.jobPostingId, jobId))
      .groupBy(auditSamples.stage);
    const [override] = await deps.db
      .select({ n: count() })
      .from(decisions)
      .innerJoin(applications, eq(applications.id, decisions.applicationId))
      .where(and(forJob, isListedOverride));
    const requests = await deps.db
      .select({ status: reviewRequests.status, n: count() })
      .from(reviewRequests)
      .innerJoin(applications, eq(applications.id, reviewRequests.applicationId))
      .where(forJob)
      .groupBy(reviewRequests.status);

    const reviews = { open: 0, upheld: 0, overturned: 0 };
    for (const r of requests) reviews[r.status] = r.n;
    return ok({
      agreement: STAGES.map(
        (stage) => samples.find((s) => s.stage === stage) ?? { stage, drawn: 0, reviewed: 0, agreed: 0 },
      ) as OversightStats['agreement'],
      overrides: override!.n,
      reviews,
    });
  }

  /** Newest first. The decider is in the audit log, not here (D10). */
  async function overrides(
    user: SessionUser,
    f: OverrideFilter,
  ): Promise<Result<{ data: OverrideItem[]; nextCursor: string | null }>> {
    const allowed = allow(user, ['hr_admin']);
    if (!allowed.ok) return allowed;
    const parsed = filters.safeParse(f);
    if (!parsed.success) return err(new DomainError('validation_failed', 'Invalid filter'));
    const { jobId, stage, outcome, cursor } = parsed.data;
    const after = cursor === undefined ? null : decode(cursor);
    if (cursor !== undefined && !after) return err(new DomainError('validation_failed', 'Invalid cursor'));
    // NaN would make drizzle drop the LIMIT entirely, so fall back to the default.
    const asked = Number.isFinite(f.limit) ? f.limit! : PAGE;
    const limit = Math.min(Math.max(Math.trunc(asked), 1), MAX_LIMIT);

    // No join to candidates: no personal data is read for this list.
    const rows = await deps.db
      .select({
        id: decisions.id,
        applicationId: decisions.applicationId,
        jobPostingId: applications.jobPostingId,
        stage: decisions.stage,
        aiBand: decisions.aiBand,
        outcome: decisions.outcome,
        reason: decisions.reason,
        decidedAt: decisions.decidedAt,
      })
      .from(decisions)
      .innerJoin(applications, eq(applications.id, decisions.applicationId))
      .where(
        and(
          isListedOverride,
          jobId ? eq(applications.jobPostingId, jobId) : undefined,
          stage ? eq(decisions.stage, stage) : undefined,
          outcome ? eq(decisions.outcome, outcome) : undefined,
          after
            ? or(
                lt(decisions.decidedAt, after.at),
                and(eq(decisions.decidedAt, after.at), lt(decisions.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(decisions.decidedAt), desc(decisions.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const titles = await deps.jobs.getJobTitles([...new Set(page.map((r) => r.jobPostingId))]);
    const last = page.at(-1);
    return ok({
      data: page.map((r) => ({
        id: r.id,
        candidateCode: candidateCode(r.applicationId),
        jobTitleBn: titles.get(r.jobPostingId)?.titleBn ?? '',
        jobTitleEn: titles.get(r.jobPostingId)?.titleEn ?? '',
        stage: r.stage as Stage,
        aiBand: r.aiBand as Outcome,
        outcome: r.outcome as Outcome,
        reason: r.reason ?? '',
        decidedAt: r.decidedAt,
      })),
      nextCursor: rows.length > limit && last ? encode(last.decidedAt, last.id) : null,
    });
  }

  return { stats, overrides };
}
