import type { Jobs } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import type { Pipeline } from '@/modules/pipeline';
import type { AuditWriter } from '@/shared/audit';
import type { Db, Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM, type Clock, type Locale } from '@/shared/kernel';
import { and, eq } from 'drizzle-orm';
import { bookings, vivaSlots } from '../infrastructure/schema';
import { when } from './bookings';

export type TimerDeps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  pipeline: Pick<Pipeline, 'transitionInTx' | 'lockStatus' | 'getForAssessment' | 'getApplicationForUser'>;
  jobs: Pick<Jobs, 'getConfigVersion' | 'getJobSchedule'>;
  notify: Notify;
  emailOf: (userId: string) => Promise<string | null>;
};

const DAY_MS = 86_400_000;

/** The booking window: opens when the candidate is invited to the viva, lapses `vivaBookingWindowDays` later (D1). */
export function registerTimers(runtime: JobsRuntime, deps: TimerDeps): void {
  const { pipeline } = deps;

  /** The application's status and when it last changed, locked until the transaction ends. */
  async function current(tx: Tx, applicationId: string) {
    const subject = await pipeline.getForAssessment(applicationId);
    if (!subject) return null;
    const status = await pipeline.lockStatus(tx, applicationId);
    // Read after the lock, so nothing can change it until this transaction ends.
    const mine = await pipeline.getApplicationForUser(subject.userId, applicationId);
    return mine && { subject, status, changedAt: mine.statusChangedAt };
  }

  /** One reminder per recipient, 24 hours before the viva, unless the booking was cancelled or moved. */
  async function remind(event: DomainEvent, tx: Tx): Promise<void> {
    const p = event.payload as { bookingId: string; slotId: string };
    const [row] = await tx
      .select({ applicationId: bookings.applicationId, slot: vivaSlots })
      .from(bookings)
      .innerJoin(vivaSlots, eq(vivaSlots.id, bookings.slotId))
      .where(and(eq(bookings.id, p.bookingId), eq(bookings.slotId, p.slotId), eq(bookings.status, 'active')));
    if (!row) return;
    const subject = await pipeline.getForAssessment(row.applicationId);
    const job = subject && (await deps.jobs.getJobSchedule(subject.jobPostingId));
    if (!subject || !job) return;
    const recipients = [
      { id: subject.userId, locale: subject.locale },
      ...row.slot.panelUserIds.map((id) => ({ id, locale: 'en' as Locale })),
    ];
    for (const r of recipients) {
      const to = await deps.emailOf(r.id);
      if (!to) continue;
      await deps.notify.enqueueEmail(tx, {
        to,
        template: 'viva_reminder',
        locale: r.locale,
        data: {
          jobTitle: r.locale === 'bn' ? job.titleBn : job.titleEn,
          startsAt: when(row.slot.startsAt, r.locale),
          location: row.slot.location,
          room: row.slot.room,
        },
        idempotencyKey: `viva_reminder:${p.bookingId}:${r.id}`,
      });
    }
  }

  async function onEvent(event: DomainEvent, tx: Tx): Promise<void> {
    if (event.type === 'VivaReminderDue') return remind(event, tx);
    const p = event.payload as { applicationId: string; to?: string; invitedAt?: string };
    if (event.type === 'ApplicationTransitioned') {
      if (p.to !== 'viva_invited') return;
      const app = await current(tx, p.applicationId);
      // A later move (the candidate already booked) means there is no window to close.
      if (app?.status !== 'viva_invited') return;
      const rules = await deps.jobs.getConfigVersion(app.subject.configVersionId);
      if (!rules) throw new Error('The job rules are missing');
      const closed = makeEvent(
        'VivaBookingWindowClosed',
        SYSTEM,
        { applicationId: p.applicationId, invitedAt: app.changedAt.toISOString() },
        deps.clock,
      );
      await runtime.publisher.publish(tx, closed, {
        startAfter: new Date(app.changedAt.getTime() + rules.vivaBookingWindowDays * DAY_MS),
      });
      return;
    }
    // A timer from an earlier invitation must not lapse a restarted window, so match the invitation time.
    const app = await current(tx, p.applicationId);
    if (app?.status !== 'viva_invited' || app.changedAt.getTime() !== new Date(p.invitedAt!).getTime())
      return;
    const done = await pipeline.transitionInTx(tx, {
      applicationId: p.applicationId,
      event: 'lapse_viva_booking',
      actor: SYSTEM,
    });
    if (!done.ok) throw done.error;
  }

  runtime.registerHandler(
    'scheduling.timers',
    ['ApplicationTransitioned', 'VivaBookingWindowClosed', 'VivaReminderDue'],
    onEvent,
  );
}
