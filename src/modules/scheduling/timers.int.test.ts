import { Client } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, makeEvent, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { registerTimers } from './application/timers';
import { bookings, vivaSlots } from './infrastructure/schema';

const DAY = 86_400_000;
const INVITED = new Date('2026-12-01T10:00:00.000Z');
const JOB = '00000000-0000-4000-8000-0000000000b1';
const USER = '00000000-0000-4000-8000-0000000000c1';
const clock = { now: () => INVITED };

let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let id: string;
let windowDays = 7;
const port = createFakeEmailPort();
const PANEL = '00000000-0000-4000-8000-0000000000d1';

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const jobs = {
    getConfigVersion: async () => ({ vivaBookingWindowDays: windowDays }),
    getJobSchedule: async () => ({ titleBn: 'x', titleEn: 'Officer', closesAt: INVITED }),
    getJobTitles: async () => new Map([[JOB, { titleBn: 'x', titleEn: 'x' }]]),
  } as never;
  pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    jobs,
    notify: {},
    files: {},
  } as never);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: port, clock });
  notify.register(rt);
  const emailOf = async (id: string) => `${id.slice(-4)}@x.test`;
  registerTimers(rt, { db: t.db, clock, audit, pipeline, jobs, notify, emailOf });
  await rt.start({ worker: false });
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  windowDays = 7;
  port.sent.length = 0;
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.bookings, scheduling.viva_slots, notify.emails, pipeline.decisions, pipeline.applications, pipeline.candidates CASCADE',
  );
  await c.query('DELETE FROM pgboss.job');
  await c.end();
  const [cand] = await t.db
    .insert(candidates)
    .values({
      userId: USER,
      fullName: 'Rahim',
      phone: '01700000000',
      district: 'Dhaka',
      university: 'DU',
      preferredLocale: 'en',
    })
    .returning({ id: candidates.id });
  const [a] = await t.db
    .insert(applications)
    .values({
      candidateId: cand!.id,
      jobPostingId: JOB,
      jobConfigVersionId: JOB,
      status: 'viva_invited',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: INVITED,
      submittedAt: INVITED,
      statusChangedAt: INVITED,
    })
    .returning({ id: applications.id });
  id = a!.id;
});

const queued = async (type: string) =>
  (
    await t.db.execute(
      sql`SELECT data, start_after FROM pgboss.job WHERE name = 'scheduling.timers' AND data->>'type' = ${type}`,
    )
  ).rows.map((r) => ({ data: r.data as DomainEvent, startAfter: new Date(r.start_after as string) }));
const status = async () => (await t.db.select().from(applications).where(eq(applications.id, id)))[0]!.status;
const invite = () =>
  rt.deliver(
    'scheduling.timers',
    makeEvent(
      'ApplicationTransitioned',
      SYSTEM,
      { applicationId: id, from: 'assessment_scoring', to: 'viva_invited', event: 'assessment_advance' },
      clock,
    ),
  );
const fire = async () => rt.deliver('scheduling.timers', (await queued('VivaBookingWindowClosed'))[0]!.data);

describe('viva booking window', () => {
  it('schedules the close the configured number of days after the invitation', async () => {
    windowDays = 5;
    await invite();
    const [timer] = await queued('VivaBookingWindowClosed');
    expect(timer!.startAfter).toEqual(new Date(INVITED.getTime() + 5 * DAY));
  });

  it('lapses an invitation nobody booked', async () => {
    await invite();
    await fire();
    expect(await status()).toBe('lapsed');
  });

  it('does nothing once the candidate booked', async () => {
    await invite();
    await t.db.update(applications).set({ status: 'viva_scheduled' }).where(eq(applications.id, id));
    await fire();
    expect(await status()).toBe('viva_scheduled');
  });

  it('ignores the timer of an earlier invitation after the window restarted', async () => {
    await invite();
    await t.db
      .update(applications)
      .set({ statusChangedAt: new Date(INVITED.getTime() + 8 * DAY) })
      .where(eq(applications.id, id));
    await fire();
    expect(await status()).toBe('viva_invited');
  });

  it('lapses once when the timer arrives twice', async () => {
    await invite();
    await fire();
    await fire();
    expect(await status()).toBe('lapsed');
    const rows = await t.db.execute(
      sql`SELECT 1 FROM trust.audit_log WHERE action = 'application.transitioned' AND entity_id = ${id}`,
    );
    expect(rows.rows).toHaveLength(1);
  });

  it('schedules nothing for other transitions or an application that already moved on', async () => {
    await rt.deliver(
      'scheduling.timers',
      makeEvent('ApplicationTransitioned', SYSTEM, { applicationId: id, to: 'viva_scheduled' }, clock),
    );
    await t.db.update(applications).set({ status: 'viva_scheduled' }).where(eq(applications.id, id));
    await invite();
    expect(await queued('VivaBookingWindowClosed')).toHaveLength(0);
  });
});

describe('viva reminder', () => {
  const book = async (status = 'active') => {
    const [slot] = await t.db
      .insert(vivaSlots)
      .values({
        jobPostingId: JOB,
        startsAt: new Date(INVITED.getTime() + 2 * DAY),
        endsAt: new Date(INVITED.getTime() + 2 * DAY + 3_600_000),
        location: 'HQ',
        room: 'R1',
        panelUserIds: [PANEL],
        chairUserId: PANEL,
        createdBy: PANEL,
      })
      .returning({ id: vivaSlots.id });
    const [b] = await t.db
      .insert(bookings)
      .values({ slotId: slot!.id, applicationId: id, status })
      .returning({ id: bookings.id });
    return makeEvent('VivaReminderDue', SYSTEM, { bookingId: b!.id, slotId: slot!.id }, clock);
  };
  const deliverMail = async () => {
    const [{ rows }] = [
      await t.db.execute(sql`SELECT count(*)::int AS n FROM notify.emails WHERE template = 'viva_reminder'`),
    ];
    return rows[0]!.n as number;
  };

  it('is queued once for the candidate and once for each panel member, even if the job runs twice', async () => {
    const ev = await book();
    await rt.deliver('scheduling.timers', ev);
    await rt.deliver('scheduling.timers', ev);
    expect(await deliverMail()).toBe(2);
  });

  it('sends nothing for a cancelled booking', async () => {
    await rt.deliver('scheduling.timers', await book('cancelled'));
    expect(await deliverMail()).toBe(0);
  });

  it('sends nothing when the timer names a slot the booking has left', async () => {
    const ev = await book();
    const stale = makeEvent(
      'VivaReminderDue',
      SYSTEM,
      {
        bookingId: (ev.payload as { bookingId: string }).bookingId,
        slotId: '00000000-0000-4000-8000-0000000000ee',
      },
      clock,
    );
    await rt.deliver('scheduling.timers', stale);
    expect(await deliverMail()).toBe(0);
  });
});
