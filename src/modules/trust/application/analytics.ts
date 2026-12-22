import { eq, sql } from 'drizzle-orm';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Db } from '@/shared/db/client';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { buildFunnel, type FunnelRow } from '../domain/funnel';
import { applicationProgress as progress } from '../infrastructure/schema';
import { uuidRe } from './pauses';

export type Duration = { medianDays: number | null; n: number };
export type JobAnalytics = { funnel: FunnelRow[]; toShortlist: Duration; toOffer: Duration };

function allow(user: SessionUser): Result<SessionUser> {
  const staff = requireStaff(user);
  return staff.ok ? requireRole(staff.value, ['hr_recruiter', 'hr_admin']) : staff;
}

/** Days from application to `at`, over the applications that got there. */
const medianDays = (at: typeof progress.offeredAt) =>
  sql<number | null>`percentile_cont(0.5) WITHIN GROUP
    (ORDER BY extract(epoch FROM (${at} - ${progress.submittedAt})) / 86400)`;
const reached = (at: typeof progress.offeredAt) => sql<number>`count(${at})::int`;

export function createAnalytics(deps: { db: Db; jobs: Pick<Jobs, 'getJobTitles'> }) {
  async function jobsWithApplications(
    user: SessionUser,
  ): Promise<Result<{ id: string; titleBn: string; titleEn: string }[]>> {
    const allowed = allow(user);
    if (!allowed.ok) return allowed;
    const rows = await deps.db.selectDistinct({ id: progress.jobPostingId }).from(progress);
    const titles = await deps.jobs.getJobTitles(rows.map((r) => r.id));
    return ok(
      rows
        .flatMap(({ id }) => {
          const t = titles.get(id);
          return t ? [{ id, titleBn: t.titleBn, titleEn: t.titleEn }] : [];
        })
        .sort((a, b) => a.titleEn.localeCompare(b.titleEn) || a.id.localeCompare(b.id)),
    );
  }

  async function forJob(user: SessionUser, jobId: string): Promise<Result<JobAnalytics>> {
    const allowed = allow(user);
    if (!allowed.ok) return allowed;
    if (!uuidRe.test(jobId) || (await deps.jobs.getJobTitles([jobId])).size === 0)
      return err(new DomainError('not_found', 'Job not found'));
    const job = eq(progress.jobPostingId, jobId);

    const flags = {
      screening: sql<boolean>`${progress.screeningPassedAt} IS NOT NULL`,
      assessment: sql<boolean>`${progress.assessmentPassedAt} IS NOT NULL`,
      viva: sql<boolean>`${progress.vivaPassedAt} IS NOT NULL`,
    };
    const standing = await deps.db
      .select({ status: progress.status, ...flags, n: sql<number>`count(*)::int` })
      .from(progress)
      .where(job)
      .groupBy(progress.status, flags.screening, flags.assessment, flags.viva);
    // The first assessment advance is the invitation to the viva: the shortlist (D4).
    const [times] = await deps.db
      .select({
        shortlistDays: medianDays(progress.assessmentPassedAt),
        shortlisted: reached(progress.assessmentPassedAt),
        offerDays: medianDays(progress.offeredAt),
        offered: reached(progress.offeredAt),
      })
      .from(progress)
      .where(job);

    return ok({
      funnel: buildFunnel(standing),
      toShortlist: { medianDays: times!.shortlistDays, n: times!.shortlisted },
      toOffer: { medianDays: times!.offerDays, n: times!.offered },
    });
  }

  return { jobsWithApplications, forJob };
}

export type Analytics = ReturnType<typeof createAnalytics>;
