import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import { makeEvent } from '@/shared/jobs';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import {
  BANDS,
  bandOf,
  CHECKIN_NOTICE_VERSION,
  CHECKIN_WINDOW_MS,
  parseAnswers,
  resolveThresholds,
  scoreOf,
  STAY_QUESTION,
  type Band,
  type CheckInStatus,
} from '../domain/checkin';
import { checkIns, employees } from '../infrastructure/schema';
import { conflict, HR, notFound, run, type OnboardingDeps } from './drafting';

/** What the employee sees of their own check-in. Never a score or a band. */
export type CheckInView = {
  id: string;
  day: number;
  status: CheckInStatus;
  dueAt: Date;
  answeredAt: Date | null;
  /** Their own answers, once given. */
  answers: number[] | null;
};

/** What HR sees: who, which day, and the band. No answers and no score. */
export type StaffCheckInRow = {
  id: string;
  day: number;
  band: Band;
  employeeName: string;
  answeredAt: Date;
};

type Row = typeof checkIns.$inferSelect;
const toView = (r: Row): CheckInView => ({
  id: r.id,
  day: r.day,
  status: r.status as CheckInStatus,
  dueAt: r.dueAt,
  answeredAt: r.answeredAt,
  answers: r.answers as number[] | null,
});

const uuid = z.uuid();
const invalid = (message: string, reason: string) =>
  err(new DomainError('validation_failed', message, { reason }));

export function createCheckIns(deps: OnboardingDeps) {
  const employeeOf = async (user: SessionUser) => {
    const [e] = await deps.db.select().from(employees).where(eq(employees.userId, user.id));
    return e ?? null;
  };
  /** The notice is shown and ticked once, before the first answer. */
  const noticeNeeded = async (employeeId: string, db: Pick<typeof deps.db, 'select'> = deps.db) =>
    !(
      await db
        .select({ id: checkIns.id })
        .from(checkIns)
        .where(and(eq(checkIns.employeeId, employeeId), eq(checkIns.noticeVersion, CHECKIN_NOTICE_VERSION)))
        .limit(1)
    )[0];

  async function listMine(user: SessionUser): Promise<Result<CheckInView[]>> {
    const role = requireRole(user, ['employee']);
    if (!role.ok) return role;
    const emp = await employeeOf(user);
    if (!emp) return notFound('Employee');
    const rows = await deps.db
      .select()
      .from(checkIns)
      .where(eq(checkIns.employeeId, emp.id))
      .orderBy(checkIns.day);
    return ok(rows.map(toView));
  }

  async function getMine(
    user: SessionUser,
    id: string,
  ): Promise<Result<{ checkIn: CheckInView; noticeRequired: boolean; noticeVersion: string }>> {
    const role = requireRole(user, ['employee']);
    if (!role.ok) return role;
    const emp = await employeeOf(user);
    if (!emp || !uuid.safeParse(id).success) return notFound('Check-in');
    const [row] = await deps.db
      .select()
      .from(checkIns)
      .where(and(eq(checkIns.id, id), eq(checkIns.employeeId, emp.id)));
    if (!row) return notFound('Check-in');
    return ok({
      checkIn: toView(row),
      noticeRequired: await noticeNeeded(emp.id),
      noticeVersion: CHECKIN_NOTICE_VERSION,
    });
  }

  async function answer(
    user: SessionUser,
    id: string,
    input: { answers: unknown; understood?: unknown },
  ): Promise<Result<{ id: string; status: CheckInStatus }>> {
    const role = requireRole(user, ['employee']);
    if (!role.ok) return role;
    const emp = await employeeOf(user);
    if (!emp || !uuid.safeParse(id).success) return notFound('Check-in');
    const answers = parseAnswers(input.answers);
    if (!answers) return invalid('Answer all four questions from 1 to 5', 'bad_answers');
    return run(deps.db, async (tx) => {
      // Lock order: employee, then check-in.
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, emp.id)).for('update');
      const [row] = await tx
        .select()
        .from(checkIns)
        .where(and(eq(checkIns.id, id), eq(checkIns.employeeId, emp.id)))
        .for('update');
      // Another employee's check-in does not exist for this one.
      if (!row) return notFound('Check-in');
      if (row.status === 'answered')
        return conflict('This check-in was already answered', 'already_answered');
      const now = deps.clock.now();
      if (row.status === 'missed' || now.getTime() > row.dueAt.getTime() + CHECKIN_WINDOW_MS)
        return conflict('This check-in is closed', 'closed');
      const understood = input.understood === true;
      if (!understood && (await noticeNeeded(emp.id, tx)))
        return invalid('Confirm that you understand what is shared', 'notice_required');
      const subject = await deps.pipeline.getForAssessment(emp.applicationId);
      if (!subject) return notFound('Employee');
      // The thresholds frozen with the job; a version from before they existed gets the defaults.
      const rules = await deps.jobs.getConfigVersion(subject.configVersionId);
      const score = scoreOf(answers);
      const band = bandOf(score, answers[STAY_QUESTION]!, resolveThresholds(rules));
      const [saved] = await tx
        .update(checkIns)
        .set({
          status: 'answered',
          answers,
          score,
          band,
          rulesVersion: `checkin.v1:${subject.configVersionId}`,
          noticeVersion: understood ? CHECKIN_NOTICE_VERSION : null,
          answeredAt: now,
        })
        .where(eq(checkIns.id, row.id))
        .returning();
      const actor = { type: 'human' as const, id: user.id };
      // The band only: never the answers or the score.
      await deps.audit.append(tx, {
        actor,
        action: 'checkin.answered',
        entityType: 'check_in',
        entityId: row.id,
        data: { checkInId: row.id, employeeId: emp.id, day: row.day, band },
      });
      // Last: if the event cannot be queued, the answer is not kept either.
      if (band === 'high')
        await deps.publisher.publish(
          tx,
          makeEvent(
            'CheckInRiskHigh',
            actor,
            { checkInId: row.id, employeeId: emp.id, day: row.day },
            deps.clock,
          ),
        );
      // No answers in the reply: the idempotency table keeps it and is never purged.
      return ok({ id: saved!.id, status: saved!.status as CheckInStatus });
    });
  }

  /** HR follow-up list. Answers and scores are not selected at all. */
  async function listForStaff(
    user: SessionUser,
    i: { band?: string } = {},
  ): Promise<Result<StaffCheckInRow[]>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    const band = i.band ?? 'high';
    if (!(BANDS as readonly string[]).includes(band)) return invalid('Unknown band', 'bad_band');
    const rows = await deps.db
      .select({
        id: checkIns.id,
        day: checkIns.day,
        band: checkIns.band,
        answeredAt: checkIns.answeredAt,
        applicationId: employees.applicationId,
      })
      .from(checkIns)
      .innerJoin(employees, eq(employees.id, checkIns.employeeId))
      .where(and(eq(checkIns.status, 'answered'), eq(checkIns.band, band)))
      .orderBy(desc(checkIns.answeredAt));
    const out: StaffCheckInRow[] = [];
    for (const r of rows) {
      const subject = await deps.pipeline.getForAssessment(r.applicationId);
      out.push({
        id: r.id,
        day: r.day,
        band: r.band as Band,
        employeeName: subject?.known.fullName ?? '',
        answeredAt: r.answeredAt!,
      });
    }
    return ok(out);
  }

  return { listMine, getMine, answer, listForStaff };
}
