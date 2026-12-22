import { and, gte, inArray, sql } from 'drizzle-orm';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Db, Tx } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { COHORT_STEP, compare, type Comparison, type GroupCount } from '../domain/fairness';
import { stageOutcomes } from '../infrastructure/schema';
import { uuidRe, type Pauses, type PauseStage } from './pauses';

export type FairnessStage = PauseStage | 'viva';

type Deps = { db: Db; pauses: Pauses; jobs: Pick<Jobs, 'getJobTitles'>; limitPct: number };

const DAY_MS = 86_400_000;

/**
 * Exact counts per group, so they must not leave this module. Only whole tens of the cohort count: otherwise a
 * reviewer could read one candidate's group from the change after deciding their case (F3).
 */
async function groupCounts(
  tx: Db | Tx,
  jobPostingId: string,
  stage: FairnessStage,
  since: Date | null,
): Promise<GroupCount[]> {
  // `since` filters on when the application entered the stage, not on when it was decided: cases held during a
  // pause and decided after the lift must not pause the job again.
  const { rows } = await tx.execute<GroupCount>(sql`
    WITH cohort AS (
      SELECT s.first_outcome, g.gender, g.division, g.university_type,
        row_number() OVER (ORDER BY s.outcome_at, s.application_id) AS rn, count(*) OVER () AS total
      FROM trust.stage_outcomes s JOIN trust.application_groups g USING (application_id)
      WHERE s.job_posting_id = ${jobPostingId} AND s.stage = ${stage} AND s.first_outcome IS NOT NULL
        AND (${since}::timestamptz IS NULL OR s.entered_at > ${since}::timestamptz)
    )
    SELECT v.dimension, v.grp AS "group", count(*)::int AS n,
      count(*) FILTER (WHERE first_outcome IN ('advance', 'selected'))::int AS passed
    FROM cohort CROSS JOIN LATERAL
      (VALUES ('gender', gender), ('division', division), ('university_type', university_type)) v(dimension, grp)
    WHERE rn <= total - total % ${COHORT_STEP}
    GROUP BY 1, 2`);
  return rows;
}

export function createFairness(deps: Deps) {
  /** hr_admin only. The whole job, one entry per stage. */
  async function forJob(
    user: SessionUser,
    jobPostingId: string,
  ): Promise<Result<Record<FairnessStage, Comparison>>> {
    const allowed = requireStaff(user);
    if (!allowed.ok) return allowed;
    const role = requireRole(allowed.value, ['hr_admin']);
    if (!role.ok) return role;
    if (!uuidRe.test(jobPostingId) || (await deps.jobs.getJobTitles([jobPostingId])).size === 0)
      return err(new DomainError('not_found', 'Job not found'));
    const stage = async (s: FairnessStage) =>
      compare(await groupCounts(deps.db, jobPostingId, s, null), deps.limitPct);
    return ok({
      screening: await stage('screening'),
      assessment: await stage('assessment'),
      viva: await stage('viva'),
    });
  }

  /** One cron tick. Returns how many pauses it asked for. */
  async function check(tx: Tx, now: Date): Promise<number> {
    const recent = await tx
      .selectDistinct({ jobPostingId: stageOutcomes.jobPostingId, stage: stageOutcomes.stage })
      .from(stageOutcomes)
      .where(
        and(
          inArray(stageOutcomes.stage, ['screening', 'assessment']),
          gte(stageOutcomes.outcomeAt, new Date(now.getTime() - DAY_MS)),
        ),
      )
      // The same order in every check makes a deadlock unlikely; if one happens, the retry or the next hour covers it.
      .orderBy(stageOutcomes.jobPostingId, stageOutcomes.stage);
    const found: Parameters<Pauses['trigger']>[1][] = [];
    for (const r of recent) {
      const stage = r.stage as PauseStage;
      const last = await deps.pauses.latest(tx, r.jobPostingId, stage, 'adverse_impact');
      if (last && last.liftedAt === null) continue;
      const counts = await groupCounts(tx, r.jobPostingId, stage, last?.liftedAt ?? null);
      const { breach, limit } = compare(counts, deps.limitPct);
      if (!breach) continue;
      found.push({
        jobPostingId: r.jobPostingId,
        stage,
        reason: 'adverse_impact',
        // Goes into the audit log and to recruiters: never a group name or a count.
        metric: { dimension: breach.dimension, ratio: breach.ratio, limit },
      });
    }
    // Last, because the audit log stays locked from the first trigger until commit.
    for (const p of found) await deps.pauses.trigger(tx, p);
    return found.length;
  }

  function register(runtime: Pick<JobsRuntime, 'registerCron'>): void {
    runtime.registerCron('trust.fairness-check', '5 * * * *', 'Asia/Dhaka', async (firedAt, tx) => {
      await check(tx, firedAt);
    });
  }

  return { forJob, check, register };
}

export type Fairness = ReturnType<typeof createFairness>;
