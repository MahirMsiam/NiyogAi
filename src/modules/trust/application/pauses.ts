import { and, desc, eq, isNull } from 'drizzle-orm';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { DomainError, err, ok, SYSTEM, type Band, type Clock, type Result } from '@/shared/kernel';
import { shouldPause, sinceLastLift, type AuditOutcome } from '../domain/pause';
import { declinePauses } from '../infrastructure/schema';

export type PauseStage = 'screening' | 'assessment';
export type PauseReason = 'audit_agreement' | 'adverse_impact';
export type PauseView = {
  id: string;
  jobPostingId: string;
  stage: PauseStage;
  reason: PauseReason;
  metric: unknown;
  startedAt: Date;
  liftedAt: Date | null;
  liftReason: string | null;
};

type Deps = { db: Db; clock: Clock; audit: AuditWriter };

export const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => err(new DomainError('not_found', 'Pause not found'));

export function createPauses(deps: Deps) {
  /** True while automatic declines are paused for this job and stage. Reads on the caller's transaction. */
  async function isActive(tx: Db | Tx, jobPostingId: string, stage: PauseStage): Promise<boolean> {
    const [row] = await tx
      .select({ id: declinePauses.id })
      .from(declinePauses)
      .where(
        and(
          eq(declinePauses.jobPostingId, jobPostingId),
          eq(declinePauses.stage, stage),
          isNull(declinePauses.liftedAt),
        ),
      );
    return row !== undefined;
  }

  /**
   * Call with the band an automatic decision would take. While paused a 'decline' becomes 'borderline' (held for a
   * person); advances and borderlines pass through unchanged. `held` tells the caller to record 'decline_paused'.
   */
  async function gateBand(
    tx: Db | Tx,
    jobPostingId: string,
    stage: PauseStage,
    band: Band,
  ): Promise<{ band: Band; held: boolean }> {
    const held = band === 'decline' && (await isActive(tx, jobPostingId, stage));
    return { band: held ? 'borderline' : band, held };
  }

  /**
   * Starts a pause; does nothing when one with the same cause is already active. The hourly fairness check calls
   * it with 'adverse_impact', the audit review with 'audit_agreement'.
   */
  async function trigger(
    tx: Tx,
    p: { jobPostingId: string; stage: PauseStage; reason: PauseReason; metric: Record<string, unknown> },
  ): Promise<void> {
    const [row] = await tx
      .insert(declinePauses)
      .values({ ...p, startedAt: deps.clock.now() })
      .onConflictDoNothing()
      .returning({ id: declinePauses.id });
    if (!row) return;
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'trust.decline_paused',
      entityType: 'decline_pause',
      entityId: row.id,
      data: { jobPostingId: p.jobPostingId, stage: p.stage, reason: p.reason, metric: p.metric },
    });
  }

  /**
   * The last pause with this cause, if any. A null `liftedAt` means it is still active; a date means that only
   * what came later counts towards a new one. The other cause's pauses never matter here.
   */
  async function latest(
    tx: Tx,
    jobPostingId: string,
    stage: PauseStage,
    reason: PauseReason,
  ): Promise<{ liftedAt: Date | null } | undefined> {
    const [last] = await tx
      .select({ liftedAt: declinePauses.liftedAt })
      .from(declinePauses)
      .where(
        and(
          eq(declinePauses.jobPostingId, jobPostingId),
          eq(declinePauses.stage, stage),
          eq(declinePauses.reason, reason),
        ),
      )
      // Postgres sorts null first in DESC order, so an active pause comes before lifted ones.
      .orderBy(desc(declinePauses.liftedAt))
      .limit(1);
    return last;
  }

  /** D6: only samples reviewed after the last lift count. Called by the audit review on its own transaction. */
  async function evaluateAudit(
    tx: Tx,
    p: { jobPostingId: string; stage: PauseStage; samples: AuditOutcome[] },
  ): Promise<void> {
    const last = await latest(tx, p.jobPostingId, p.stage, 'audit_agreement');
    if (last && last.liftedAt === null) return;
    const counted = sinceLastLift(p.samples, last?.liftedAt ?? null);
    if (!shouldPause(counted)) return;
    const agreeing = counted.filter((s) => s.agree).length;
    await trigger(tx, {
      jobPostingId: p.jobPostingId,
      stage: p.stage,
      reason: 'audit_agreement',
      metric: { samples: counted.length, agreeing, agreement: agreeing / counted.length },
    });
  }

  async function lift(
    admin: SessionUser,
    pauseId: string,
    reason: string,
    jobPostingId?: string,
  ): Promise<Result<void>> {
    const allowed = requireStaff(admin);
    if (!allowed.ok) return allowed;
    const role = requireRole(allowed.value, ['hr_admin']);
    if (!role.ok) return role;
    if (!uuidRe.test(pauseId) || (jobPostingId !== undefined && !uuidRe.test(jobPostingId)))
      return notFound();
    const why = reason.trim();
    if (why.length < 10)
      return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));
    return withTx(deps.db, async (tx) => {
      const [row] = await tx
        .update(declinePauses)
        .set({ liftedAt: deps.clock.now(), liftedBy: admin.id, liftReason: why })
        .where(
          and(
            eq(declinePauses.id, pauseId),
            isNull(declinePauses.liftedAt),
            jobPostingId ? eq(declinePauses.jobPostingId, jobPostingId) : undefined,
          ),
        )
        .returning({
          jobPostingId: declinePauses.jobPostingId,
          stage: declinePauses.stage,
        });
      if (!row) return notFound();
      await deps.audit.append(tx, {
        actor: { type: 'human', id: admin.id },
        action: 'trust.decline_pause_lifted',
        entityType: 'decline_pause',
        entityId: pauseId,
        data: { jobPostingId: row.jobPostingId, stage: row.stage },
      });
      return ok(undefined);
    });
  }

  /** Active pauses (all jobs, or one job) plus that job's history, for staff screens and the banner. */
  async function list(
    user: SessionUser,
    filter: { jobPostingId?: string; activeOnly?: boolean } = {},
  ): Promise<Result<PauseView[]>> {
    const allowed = requireStaff(user);
    if (!allowed.ok) return allowed;
    const role = requireRole(allowed.value, ['hr_recruiter', 'hr_admin']);
    if (!role.ok) return role;
    if (filter.jobPostingId !== undefined && !uuidRe.test(filter.jobPostingId)) return ok([]);
    const rows = await deps.db
      .select({
        id: declinePauses.id,
        jobPostingId: declinePauses.jobPostingId,
        stage: declinePauses.stage,
        reason: declinePauses.reason,
        metric: declinePauses.metric,
        startedAt: declinePauses.startedAt,
        liftedAt: declinePauses.liftedAt,
        liftReason: declinePauses.liftReason,
      })
      .from(declinePauses)
      .where(
        and(
          filter.jobPostingId ? eq(declinePauses.jobPostingId, filter.jobPostingId) : undefined,
          filter.activeOnly ? isNull(declinePauses.liftedAt) : undefined,
        ),
      )
      .orderBy(desc(declinePauses.startedAt));
    return ok(rows as PauseView[]);
  }

  return { isActive, gateBand, trigger, latest, evaluateAudit, lift, list };
}

export type Pauses = ReturnType<typeof createPauses>;
