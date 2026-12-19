import { and, asc, eq, gt, notExists, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Jobs } from '@/modules/jobs';
import type { SessionUser } from '@/modules/identity';
import type { Notify } from '@/modules/notify';
import type { Pipeline } from '@/modules/pipeline';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent, type EventPublisher, type JobsRuntime } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Clock, type Result } from '@/shared/kernel';
import { buildIcs } from '../domain/ics';
import { canReschedule } from '../domain/slot';
import { bookings, vivaSlots } from '../infrastructure/schema';
import type { Slot } from './slots';

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getJobSchedule'>;
  pipeline: Pick<Pipeline, 'transitionInTx' | 'lockStatus'>;
  /** The candidate's own application, locked until the transaction ends; null if it is not theirs. */
  ownedApplication: (
    tx: Tx,
    userId: string,
    id: string,
  ) => Promise<{ id: string; jobPostingId: string; status: string } | null>;
};

export type Booking = { id: string; slotId: string; applicationId: string; rescheduleCount: number };

const uuid = z.string().uuid();
const notFound = (what: string) => err(new DomainError('not_found', `${what} not found`));
const conflict = (m: string) => err(new DomainError('conflict', m));
const toBooking = (r: typeof bookings.$inferSelect): Booking => ({
  id: r.id,
  slotId: r.slotId,
  applicationId: r.applicationId,
  rescheduleCount: r.rescheduleCount,
});

/** Thrown inside a transaction to undo every write; the caller turns it back into an `err`. */
class Undo extends Error {
  constructor(readonly error: DomainError) {
    super(error.message);
  }
}

export const when = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'Asia/Dhaka',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(d);

export function createBookings(deps: Deps) {
  const run = async <T>(fn: (tx: Tx) => Promise<Result<T>>): Promise<Result<T>> => {
    try {
      return await withTx(deps.db, fn);
    } catch (e) {
      if (e instanceof Undo) return err(e.error);
      // The slot was deleted after we read it; the rollback already undid every write.
      const pg = e as { code?: string; cause?: { code?: string } };
      if ((pg.code ?? pg.cause?.code) === '23503')
        return err(new DomainError('conflict', 'That slot is no longer available'));
      throw e;
    }
  };

  async function notifyBooked(
    tx: Tx,
    user: SessionUser,
    app: { id: string; jobPostingId: string },
    slot: typeof vivaSlots.$inferSelect,
    bookingId: string,
    template: 'viva_booked' | 'viva_rescheduled',
  ) {
    const job = await deps.jobs.getJobSchedule(app.jobPostingId);
    if (!job) return;
    const title = user.locale === 'bn' ? job.titleBn : job.titleEn;
    await deps.notify.enqueueEmail(tx, {
      to: user.email,
      template,
      locale: user.locale,
      data: {
        jobTitle: title,
        startsAt: when(slot.startsAt, user.locale),
        location: slot.location,
        room: slot.room,
      },
      idempotencyKey: `${template}:${bookingId}`,
      attachments: [
        {
          filename: 'viva.ics',
          contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
          content: buildIcs({
            uid: bookingId,
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            summary: `Viva: ${title}`,
            location: `${slot.location}, room ${slot.room}`,
            now: deps.clock.now(),
          }),
        },
      ],
    });
    // The 24-hour reminder; a slot closer than that has no reminder to send.
    const remindAt = new Date(slot.startsAt.getTime() - 86_400_000);
    if (remindAt > deps.clock.now())
      await deps.publisher.publish(
        tx,
        makeEvent('VivaReminderDue', SYSTEM, { bookingId, slotId: slot.id }, deps.clock),
        { startAfter: remindAt },
      );
  }

  const freeSlot = async (tx: Tx, slotId: string, jobPostingId: string) => {
    const [slot] = await tx.select().from(vivaSlots).where(eq(vivaSlots.id, slotId));
    if (!slot || slot.jobPostingId !== jobPostingId) return null;
    return slot;
  };

  async function openSlots(user: SessionUser, applicationId: string): Promise<Result<Slot[]>> {
    return run(async (tx) => {
      const app = await deps.ownedApplication(tx, user.id, applicationId);
      if (!app) return notFound('Application');
      // viva_scheduled too: the one reschedule picks from the same free slots.
      if (app.status !== 'viva_invited' && app.status !== 'viva_scheduled') return ok([]);
      const rows = await tx
        .select()
        .from(vivaSlots)
        .where(
          and(
            eq(vivaSlots.jobPostingId, app.jobPostingId),
            gt(vivaSlots.startsAt, deps.clock.now()),
            notExists(
              tx
                .select({ one: sql`1` })
                .from(bookings)
                .where(and(eq(bookings.slotId, vivaSlots.id), eq(bookings.status, 'active'))),
            ),
          ),
        )
        .orderBy(asc(vivaSlots.startsAt));
      // Candidates see when and where, never who sits on the panel.
      return ok(rows.map((r) => ({ ...r, panelUserIds: [], chairUserId: '' })));
    });
  }

  async function book(user: SessionUser, input: { applicationId: string; slotId: string }) {
    if (!uuid.safeParse(input.slotId).success) return notFound('Slot');
    return run(async (tx) => {
      // Lock order: application, then booking.
      const app = await deps.ownedApplication(tx, user.id, input.applicationId);
      if (!app) return notFound('Application');
      if (app.status !== 'viva_invited') return conflict('This application cannot book a viva now');
      const slot = await freeSlot(tx, input.slotId, app.jobPostingId);
      if (!slot) return notFound('Slot');
      if (slot.startsAt <= deps.clock.now()) return conflict('That slot has already started');
      const [row] = await tx
        .insert(bookings)
        .values({ slotId: slot.id, applicationId: app.id, bookedAt: deps.clock.now() })
        .onConflictDoNothing()
        .returning();
      if (!row) return conflict('That slot was just taken');
      await notifyBooked(tx, user, app, slot, row.id, 'viva_booked');
      await deps.publisher.publish(
        tx,
        makeEvent(
          'VivaBooked',
          { type: 'candidate', id: user.id },
          { applicationId: app.id, bookingId: row.id },
          deps.clock,
        ),
      );
      await deps.audit.append(tx, {
        actor: { type: 'candidate', id: user.id },
        action: 'viva.booked',
        entityType: 'booking',
        entityId: row.id,
        data: { applicationId: app.id, slotId: slot.id },
      });
      // Last: it appends its own audit entry.
      const moved = await deps.pipeline.transitionInTx(tx, {
        applicationId: app.id,
        event: 'book_viva',
        actor: { type: 'candidate', id: user.id },
      });
      if (!moved.ok) throw new Undo(moved.error);
      return ok(toBooking(row));
    });
  }

  async function reschedule(user: SessionUser, input: { bookingId: string; slotId: string }) {
    if (!uuid.safeParse(input.bookingId).success) return notFound('Booking');
    if (!uuid.safeParse(input.slotId).success) return notFound('Slot');
    return run(async (tx) => {
      const [probe] = await tx
        .select({ applicationId: bookings.applicationId })
        .from(bookings)
        .where(eq(bookings.id, input.bookingId));
      if (!probe) return notFound('Booking');
      const app = await deps.ownedApplication(tx, user.id, probe.applicationId);
      if (!app) return notFound('Booking');
      const [old] = await tx.select().from(bookings).where(eq(bookings.id, input.bookingId)).for('update');
      if (!old || old.status !== 'active' || app.status !== 'viva_scheduled')
        return conflict('This booking cannot be moved');
      if (old.slotId === input.slotId) return conflict('Choose a different slot');
      const [oldSlot] = await tx.select().from(vivaSlots).where(eq(vivaSlots.id, old.slotId));
      if (!canReschedule(deps.clock.now(), oldSlot!.startsAt, old.rescheduleCount))
        return conflict('A booking can be moved once, at least 24 hours before it starts');
      const slot = await freeSlot(tx, input.slotId, app.jobPostingId);
      if (!slot) return notFound('Slot');
      if (slot.startsAt <= deps.clock.now()) return conflict('That slot has already started');
      const now = deps.clock.now();
      await tx.update(bookings).set({ status: 'cancelled', closedAt: now }).where(eq(bookings.id, old.id));
      const [row] = await tx
        .insert(bookings)
        .values({
          slotId: slot.id,
          applicationId: app.id,
          rescheduleCount: old.rescheduleCount + 1,
          bookedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      // The swap is one unit: a taken slot keeps the old booking.
      if (!row) throw new Undo(new DomainError('conflict', 'That slot was just taken'));
      await notifyBooked(tx, user, app, slot, row.id, 'viva_rescheduled');
      await deps.audit.append(tx, {
        actor: { type: 'candidate', id: user.id },
        action: 'viva.rescheduled',
        entityType: 'booking',
        entityId: row.id,
        data: { applicationId: app.id, fromSlotId: old.slotId, toSlotId: slot.id },
      });
      return ok(toBooking(row));
    });
  }

  /** Pipeline cannot call scheduling, so a withdrawal frees the slot a moment later, with retries. */
  async function onTransitioned(event: DomainEvent, tx: Tx): Promise<void> {
    const p = event.payload as { applicationId: string; to: string };
    if (p.to !== 'withdrawn') return;
    await deps.pipeline.lockStatus(tx, p.applicationId);
    const [row] = await tx
      .update(bookings)
      .set({ status: 'cancelled', closedAt: deps.clock.now() })
      .where(and(eq(bookings.applicationId, p.applicationId), eq(bookings.status, 'active')))
      .returning({ id: bookings.id, slotId: bookings.slotId });
    if (!row) return;
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'viva.booking_cancelled',
      entityType: 'booking',
      entityId: row.id,
      data: { applicationId: p.applicationId, slotId: row.slotId, reason: 'withdrawn' },
    });
  }

  return { openSlots, book, reschedule, onTransitioned };
}

export type Bookings = ReturnType<typeof createBookings>;

export function registerBookingHandlers(runtime: JobsRuntime, deps: Deps): void {
  runtime.registerHandler(
    'scheduling.bookings',
    ['ApplicationTransitioned'],
    createBookings(deps).onTransitioned,
  );
}
