import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline } from '@/modules/pipeline';
import { ownedApplication } from '@/modules/pipeline/application/queries';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, makeEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createBookings, registerBookingHandlers } from './application/bookings';
import { bookings, vivaSlots } from './infrastructure/schema';

let t: TestDb;
let rt: JobsRuntime;
let svc: ReturnType<typeof createBookings>;
let now = new Date('2026-12-19T08:00:00.000Z');
const clock = { now: () => now };
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const JOB = U(900);
const cand = (n: number): SessionUser =>
  ({
    id: U(n),
    sessionId: 's',
    email: `c${n}@c.test`,
    role: 'candidate',
    accessLevel: 1,
    locale: 'en',
    mfaEnrolled: false,
    mfaVerified: false,
  }) as SessionUser;
const RAHIM = cand(11);
const KARIM = cand(12);
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);
const q = async (s: string) => (await t.db.execute(sql.raw(s))).rows;
const days = (d: number, h = 0) => new Date(now.getTime() + d * 86_400_000 + h * 3_600_000);

async function app(user: SessionUser, status = 'viva_invited', job = JOB) {
  const [c] = await t.db
    .insert(candidates)
    .values({
      userId: user.id,
      fullName: 'N',
      phone: '0',
      district: 'D',
      university: 'U',
      preferredLocale: 'en',
    })
    .onConflictDoNothing()
    .returning({ id: candidates.id });
  const cid =
    c?.id ??
    (
      await t.db
        .select({ id: candidates.id })
        .from(candidates)
        .where(sql`user_id = ${user.id}`)
    )[0]!.id;
  const [a] = await t.db
    .insert(applications)
    .values({
      candidateId: cid,
      jobPostingId: job,
      jobConfigVersionId: job,
      status: status as 'viva_invited',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: now,
      submittedAt: now,
      statusChangedAt: now,
    })
    .returning({ id: applications.id });
  return a!.id;
}
async function slot(startsAt: Date, job = JOB) {
  const [s] = await t.db
    .insert(vivaSlots)
    .values({
      jobPostingId: job,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      location: 'HQ',
      room: 'R1',
      panelUserIds: [U(1)],
      chairUserId: U(1),
      createdBy: U(5),
    })
    .returning({ id: vivaSlots.id });
  return s!.id;
}
const status = async (id: string) =>
  (await q(`SELECT status FROM pipeline.applications WHERE id = '${id}'`))[0]!.status;
const rows = async () => await t.db.select().from(bookings).orderBy(bookings.bookedAt);

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  notify.register(rt);
  const jobs = {
    getJobSchedule: async () => ({ titleBn: 'পদ', titleEn: 'Officer', closesAt: now }),
  };
  const pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs: jobs as never,
    files: {} as never,
  });
  // Stand in for the guard the scheduling module registers elsewhere; book_viva is not guarded.
  svc = createBookings({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    pipeline,
    ownedApplication,
  });
  registerBookingHandlers(rt, {
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    pipeline,
    ownedApplication,
  });
  // The reminder is only published to a registered handler; the timers module is not under test here.
  rt.registerHandler('scheduling.timers', 'VivaReminderDue', async () => {});
  await rt.start({ worker: false });
}, 120_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  now = new Date('2026-12-19T08:00:00.000Z');
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.panel_scores, scheduling.bookings, scheduling.viva_slots, pipeline.decisions, pipeline.applications, pipeline.candidates, notify.emails CASCADE',
  );
  await c.end();
});

describe('openSlots', () => {
  it("returns not_found for another candidate's application", async () => {
    const a = await app(RAHIM);
    expect(code(await svc.openSlots(KARIM, a))).toBe('not_found');
  });
  it('lists only free, future slots of the same job for a viva_invited application', async () => {
    const a = await app(RAHIM);
    const free = await slot(days(3));
    await slot(days(-1)); // past
    await slot(days(3), U(901)); // other job
    const taken = await slot(days(4));
    await t.db.insert(bookings).values({ slotId: taken, applicationId: await app(KARIM) });
    const r = await svc.openSlots(RAHIM, a);
    expect(r.ok && r.value.map((s) => s.id)).toEqual([free]);
  });
  it('still lists free slots while viva_scheduled, for the one reschedule', async () => {
    const a = await app(RAHIM, 'viva_scheduled');
    const free = await slot(days(3));
    const r = await svc.openSlots(RAHIM, a);
    expect(r.ok && r.value.map((s) => s.id)).toEqual([free]);
  });
  it('shows nothing once the viva is over', async () => {
    const a = await app(RAHIM, 'viva_completed');
    await slot(days(3));
    const r = await svc.openSlots(RAHIM, a);
    expect(r.ok && r.value).toEqual([]);
  });
});

describe('book', () => {
  it('books, moves to viva_scheduled, queues one email and audits', async () => {
    const a = await app(RAHIM);
    const s = await slot(days(3));
    const r = await svc.book(RAHIM, { applicationId: a, slotId: s });
    expect(code(r)).toBe('ok');
    expect(await status(a)).toBe('viva_scheduled');
    expect(await rows()).toHaveLength(1);
    const mail = await q(`SELECT template, "to" FROM notify.emails`);
    expect(mail).toEqual([{ template: 'viva_booked', to: 'c11@c.test' }]);
    const acts = (await q(`SELECT action FROM trust.audit_log ORDER BY seq`)).map((x) => x.action);
    expect(acts).toContain('viva.booked');
    expect(acts).toContain('application.transitioned');
  });
  it("refuses another candidate's application and a slot of another job", async () => {
    const a = await app(RAHIM);
    const s = await slot(days(3));
    expect(code(await svc.book(KARIM, { applicationId: a, slotId: s }))).toBe('not_found');
    expect(code(await svc.book(RAHIM, { applicationId: a, slotId: await slot(days(3), U(901)) }))).toBe(
      'not_found',
    );
    expect(code(await svc.book(RAHIM, { applicationId: a, slotId: await slot(days(-1)) }))).toBe('conflict');
    expect(await rows()).toHaveLength(0);
  });
  it('lets exactly one of two concurrent candidates take the last slot', async () => {
    const a1 = await app(RAHIM);
    const a2 = await app(KARIM);
    const s = await slot(days(3));
    const res = await Promise.all([
      svc.book(RAHIM, { applicationId: a1, slotId: s }),
      svc.book(KARIM, { applicationId: a2, slotId: s }),
    ]);
    expect(res.map(code).sort()).toEqual(['conflict', 'ok']);
    expect(await rows()).toHaveLength(1);
    const loser = (await status(a1)) === 'viva_scheduled' ? a2 : a1;
    expect(await status(loser)).toBe('viva_invited');
  });
  it('a slot deleted after the check is a conflict and leaves nothing behind (L3)', async () => {
    const a = await app(RAHIM);
    const s = await slot(days(3));
    const hold = new Client({ connectionString: t.migratorUrl });
    await hold.connect();
    await hold.query('BEGIN');
    await hold.query('SELECT 1 FROM scheduling.viva_slots WHERE id = $1 FOR UPDATE', [s]);
    // The booking reads the slot, then its insert waits on our row lock; deleting the slot makes the FK fail.
    const pending = svc.book(RAHIM, { applicationId: a, slotId: s });
    await new Promise((r) => setTimeout(r, 1500));
    await hold.query('DELETE FROM scheduling.viva_slots WHERE id = $1', [s]);
    await hold.query('COMMIT');
    await hold.end();
    expect(code(await pending)).toBe('conflict');
    expect(await rows()).toHaveLength(0);
    expect(await status(a)).toBe('viva_invited');
  });
  it('refuses a second booking when already viva_scheduled', async () => {
    const a = await app(RAHIM);
    await svc.book(RAHIM, { applicationId: a, slotId: await slot(days(3)) });
    expect(code(await svc.book(RAHIM, { applicationId: a, slotId: await slot(days(4)) }))).toBe('conflict');
    expect(await rows()).toHaveLength(1);
  });
});

describe('reschedule', () => {
  async function booked(startsAt = days(3)) {
    const a = await app(RAHIM);
    const s = await slot(startsAt);
    const b = await svc.book(RAHIM, { applicationId: a, slotId: s });
    if (!b.ok) throw b.error;
    return { a, s, bookingId: b.value.id };
  }
  it('swaps atomically, once, and keeps the status', async () => {
    const { a, s, bookingId } = await booked();
    const s2 = await slot(days(4));
    const r = await svc.reschedule(RAHIM, { bookingId, slotId: s2 });
    expect(code(r)).toBe('ok');
    const all = await rows();
    expect(all.map((b) => [b.slotId, b.status, b.rescheduleCount])).toEqual([
      [s, 'cancelled', 0],
      [s2, 'active', 1],
    ]);
    expect(await status(a)).toBe('viva_scheduled');
    const again = await svc.reschedule(RAHIM, { bookingId: all[1]!.id, slotId: await slot(days(5)) });
    expect(code(again)).toBe('conflict');
    expect(await audited(t.db, 'viva.rescheduled', all[1]!.id)).toEqual([
      { actor: 'candidate', by: RAHIM.id, data: { applicationId: a, fromSlotId: s, toSlotId: s2 } },
    ]);
    expect(
      (await q(`SELECT template FROM notify.emails ORDER BY created_at`)).map((x) => x.template),
    ).toEqual(['viva_booked', 'viva_rescheduled']);
  });
  it('refuses the move into a taken slot without cancelling the old booking', async () => {
    const { bookingId } = await booked();
    const taken = await slot(days(4));
    await t.db.insert(bookings).values({ slotId: taken, applicationId: await app(KARIM) });
    expect(code(await svc.reschedule(RAHIM, { bookingId, slotId: taken }))).toBe('conflict');
    expect((await rows()).filter((b) => b.status === 'active')).toHaveLength(2);
  });
  it('refuses another candidate and the same slot', async () => {
    const { s, bookingId } = await booked();
    expect(code(await svc.reschedule(KARIM, { bookingId, slotId: await slot(days(4)) }))).toBe('not_found');
    expect(code(await svc.reschedule(RAHIM, { bookingId, slotId: s }))).toBe('conflict');
  });
  it('enforces the 24 hour rule to the millisecond', async () => {
    const start = days(3);
    const { bookingId } = await booked(start);
    const next = await slot(days(5));
    now = new Date(start.getTime() - 86_400_000 - 1);
    expect(code(await svc.reschedule(RAHIM, { bookingId, slotId: next }))).toBe('ok');
  });
  it('refuses one millisecond inside the 24 hour notice', async () => {
    const start = days(3);
    const { bookingId } = await booked(start);
    const next = await slot(days(5));
    now = new Date(start.getTime() - 86_400_000 + 1);
    expect(code(await svc.reschedule(RAHIM, { bookingId, slotId: next }))).toBe('conflict');
  });
});

describe('withdrawal handler', () => {
  const withdrawn = (applicationId: string, to = 'withdrawn') =>
    makeEvent(
      'ApplicationTransitioned',
      SYSTEM,
      { applicationId, from: 'viva_scheduled', to, event: 'withdraw' },
      clock,
    );
  it('cancels the active booking so the slot can be booked again', async () => {
    const a = await app(RAHIM);
    const s = await slot(days(3));
    await svc.book(RAHIM, { applicationId: a, slotId: s });
    await t.db.execute(sql`UPDATE pipeline.applications SET status = 'withdrawn' WHERE id = ${a}`);
    await rt.deliver('scheduling.bookings', withdrawn(a));
    const [cancelled, ...rest] = await rows();
    expect([cancelled!.status, rest]).toEqual(['cancelled', []]);
    expect(await audited(t.db, 'viva.booking_cancelled', cancelled!.id)).toEqual([
      { actor: 'system', by: null, data: { applicationId: a, slotId: s, reason: 'withdrawn' } },
    ]);
    const k = await app(KARIM);
    expect(code(await svc.book(KARIM, { applicationId: k, slotId: s }))).toBe('ok');
  });
  it('ignores other transitions', async () => {
    const a = await app(RAHIM);
    await svc.book(RAHIM, { applicationId: a, slotId: await slot(days(3)) });
    await rt.deliver('scheduling.bookings', withdrawn(a, 'lapsed'));
    expect((await rows()).map((b) => b.status)).toEqual(['active']);
  });
});

describe('calendar file and reminder', () => {
  const mail = async (template: string) =>
    (await q(`SELECT data FROM notify.emails WHERE template = '${template}'`)) as {
      data: Record<string, string>;
    }[];
  const timers = async () =>
    (await q(`SELECT start_after FROM pgboss.job WHERE data->>'type' = 'VivaReminderDue'`)) as {
      start_after: string;
    }[];

  it('attaches an .ics to the booking email and schedules a reminder 24 hours before', async () => {
    await q(`DELETE FROM pgboss.job`);
    const a = await app(RAHIM);
    const start = days(3);
    const s = await slot(start);
    expect(code(await svc.book(RAHIM, { applicationId: a, slotId: s }))).toBe('ok');
    const [row] = await mail('viva_booked');
    expect(JSON.parse(row!.data.__attachments!)[0].content).toContain('BEGIN:VCALENDAR');
    const [timer] = await timers();
    expect(new Date(timer!.start_after)).toEqual(new Date(start.getTime() - 86_400_000));
  });

  it('schedules no reminder when the slot is less than 24 hours away', async () => {
    await q(`DELETE FROM pgboss.job`);
    const a = await app(RAHIM);
    expect(code(await svc.book(RAHIM, { applicationId: a, slotId: await slot(days(0, 5)) }))).toBe('ok');
    expect(await timers()).toHaveLength(0);
  });
});
