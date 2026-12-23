import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { withTx, type Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { CHECKIN_WINDOW_MS, dueDates } from '../domain/checkin';
import { checkIns, employees } from '../infrastructure/schema';
import type { OnboardingDeps } from './drafting';

const scheduled = z.object({ employeeId: z.uuid() });
const due = z.object({ employeeId: z.uuid(), day: z.number().int(), dueAt: z.iso.datetime() });
const closed = z.object({ checkInId: z.uuid() });
const risk = z.object({ checkInId: z.uuid() });

/** Who is mailed and in what language: the employee's own details, read from the application. */
async function whoIs(deps: OnboardingDeps, emp: typeof employees.$inferSelect) {
  const subject = await deps.pipeline.getForAssessment(emp.applicationId);
  return {
    locale: subject?.locale ?? 'en',
    name: subject?.known.fullName ?? '',
    to: await deps.identity.getEmail(emp.userId),
  };
}

/**
 * The check-in clock: `EmployeeCreated` schedules four delayed `CheckInDue` events, each opens its row and mails
 * the employee, `CheckInClosed` marks an unanswered one missed, and `CheckInRiskHigh` alerts the manager and HR.
 */
export function createCheckInHandlers(deps: OnboardingDeps) {
  async function schedule(tx: Tx, employeeId: string): Promise<void> {
    // The marker is the guard: a second `EmployeeCreated` for the same employee finds it set and schedules nothing.
    const [emp] = await tx
      .update(employees)
      .set({ checkInsScheduledAt: deps.clock.now() })
      .where(and(eq(employees.id, employeeId), isNull(employees.checkInsScheduledAt)))
      .returning();
    if (!emp) return;
    for (const d of dueDates(emp.joiningDate, deps.clock.now()))
      await deps.publisher.publish(
        tx,
        makeEvent(
          'CheckInDue',
          SYSTEM,
          { employeeId: emp.id, day: d.day, dueAt: d.dueAt.toISOString() },
          deps.clock,
        ),
        { startAfter: d.dueAt },
      );
  }

  const logMissed = (tx: Tx, row: typeof checkIns.$inferSelect) =>
    deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'checkin.missed',
      entityType: 'check_in',
      entityId: row.id,
      data: { checkInId: row.id, employeeId: row.employeeId, day: row.day },
    });

  /** Opens the check-in and mails the employee once; a second event for the same day finds the row and stops. */
  async function open(tx: Tx, p: z.infer<typeof due>): Promise<void> {
    // Lock order: employee, then check-in.
    const [emp] = await tx.select().from(employees).where(eq(employees.id, p.employeeId)).for('update');
    if (!emp) return;
    const dueAt = new Date(p.dueAt);
    const closesAt = new Date(dueAt.getTime() + CHECKIN_WINDOW_MS);
    // Delivered after the window: record it as missed, with no mail and no close job.
    const late = deps.clock.now().getTime() > closesAt.getTime();
    const [row] = await tx
      .insert(checkIns)
      .values({ employeeId: emp.id, day: p.day, dueAt, status: late ? 'missed' : 'open' })
      .onConflictDoNothing()
      .returning();
    if (!row) return;
    if (late) {
      await logMissed(tx, row);
      return;
    }
    const who = await whoIs(deps, emp);
    if (who.to)
      await deps.notify.enqueueEmail(tx, {
        to: who.to,
        template: 'checkin_due',
        locale: who.locale,
        data: { day: String(row.day), portalUrl: `${deps.appUrl}/${who.locale}/me/onboarding` },
        idempotencyKey: `checkin_due:${row.id}`,
      });
    await deps.publisher.publish(tx, makeEvent('CheckInClosed', SYSTEM, { checkInId: row.id }, deps.clock), {
      startAfter: closesAt,
    });
  }

  /** An unanswered check-in becomes missed. No mail, and no alert: silence says nothing about the person. */
  async function close(tx: Tx, checkInId: string): Promise<void> {
    const [peek] = await tx.select().from(checkIns).where(eq(checkIns.id, checkInId));
    if (!peek) return;
    await tx
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, peek.employeeId))
      .for('update');
    const [row] = await tx.select().from(checkIns).where(eq(checkIns.id, checkInId)).for('update');
    if (!row || row.status !== 'open') return;
    await tx.update(checkIns).set({ status: 'missed' }).where(eq(checkIns.id, row.id));
    await logMissed(tx, row);
  }

  /** The alert: the name and the day, and that a follow-up is advised. Never the answers, the score or the band. */
  async function alert(tx: Tx, checkInId: string): Promise<void> {
    const [peek] = await tx.select().from(checkIns).where(eq(checkIns.id, checkInId));
    if (!peek) return;
    await tx
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, peek.employeeId))
      .for('update');
    const [row] = await tx.select().from(checkIns).where(eq(checkIns.id, checkInId)).for('update');
    if (!row || row.band !== 'high' || row.alertSentAt) return;
    const [emp] = await tx.select().from(employees).where(eq(employees.id, row.employeeId));
    if (!emp) return;
    const who = await whoIs(deps, emp);
    const admins = await deps.identity.emailsWithRole(['hr_admin']);
    // The manager has no account and no language on file: the employee's language is the best guess.
    const byEmail = new Map<string, (typeof admins)[number]>();
    for (const r of [
      { email: emp.reportingManagerEmail, locale: who.locale as (typeof admins)[number]['locale'] },
      ...admins,
    ]) {
      const email = r.email.trim().toLowerCase();
      if (!byEmail.has(email)) byEmail.set(email, { ...r, email });
    }
    const recipients = [...byEmail.values()];
    for (const r of recipients)
      await deps.notify.enqueueEmail(tx, {
        to: r.email,
        template: 'checkin_alert',
        locale: r.locale,
        data: { employeeName: who.name, day: String(row.day) },
        idempotencyKey: `checkin_alert:${row.id}:${r.email}`,
      });
    await tx.update(checkIns).set({ alertSentAt: deps.clock.now() }).where(eq(checkIns.id, row.id));
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'checkin.alert_sent',
      entityType: 'check_in',
      entityId: row.id,
      data: { checkInId: row.id, employeeId: row.employeeId, day: row.day },
    });
  }

  return {
    /** Run the job's work now (the seed has no worker). */
    openNow: (employeeId: string, day: number, dueAt: Date) =>
      withTx(deps.db, (tx) => open(tx, { employeeId, day, dueAt: dueAt.toISOString() })),
    closeNow: (checkInId: string) => withTx(deps.db, (tx) => close(tx, checkInId)),
    register(runtime: JobsRuntime): void {
      runtime.registerHandler('onboarding.checkin_schedule', 'EmployeeCreated', (e: DomainEvent, tx: Tx) =>
        schedule(tx, scheduled.parse(e.payload).employeeId),
      );
      runtime.registerHandler('onboarding.checkin_due', 'CheckInDue', (e: DomainEvent, tx: Tx) =>
        open(tx, due.parse(e.payload)),
      );
      runtime.registerHandler('onboarding.checkin_closed', 'CheckInClosed', (e: DomainEvent, tx: Tx) =>
        close(tx, closed.parse(e.payload).checkInId),
      );
      runtime.registerHandler('onboarding.checkin_alert', 'CheckInRiskHigh', (e: DomainEvent, tx: Tx) =>
        alert(tx, risk.parse(e.payload).checkInId),
      );
    },
  };
}
