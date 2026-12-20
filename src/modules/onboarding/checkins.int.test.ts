import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createJobsRuntime, makeEvent, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { CAND, createWorld, type World } from '../../../tests/helpers/onboarding';

let t: TestDb;
let rt: JobsRuntime;
let x: World;
let employeeId: string;

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  x = createWorld(t, rt);
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  await x.reset();
  employeeId = (await x.hire(CAND)).employeeId;
});

const DAY = 86_400_000;
const checkIns = () => x.rows(sql`SELECT * FROM onboarding.check_ins ORDER BY day`);
const dueJobs = async () =>
  (await x.queued('CheckInDue')).map((r) => ({
    event: r.data as DomainEvent<{ employeeId: string; day: number; dueAt: string }>,
    startAfter: new Date(r.start_after as string),
  }));
const created = () =>
  makeEvent('EmployeeCreated', SYSTEM, { employeeId, userId: CAND.id, accessLevel: 3 }, x.clock);
const dueEvent = (day: number, dueAt: Date) =>
  makeEvent('CheckInDue', SYSTEM, { employeeId, day, dueAt: dueAt.toISOString() }, x.clock);
const schedule = (e: DomainEvent = created()) => rt.deliver('onboarding.checkin_schedule', e);
const open = (e: DomainEvent) => rt.deliver('onboarding.checkin_due', e);
/** Joining date in the test world is 2027-01-15. */
const dueAt = (day: number) => new Date(Date.parse('2027-01-15T03:00:00Z') + day * DAY);

describe('scheduling the check-ins (P4)', () => {
  it('queues four delayed CheckInDue events for days 7, 30, 60 and 90 at 09:00 Dhaka', async () => {
    await schedule();
    const jobs = (await dueJobs()).sort((a, b) => a.event.payload.day - b.event.payload.day);
    expect(jobs.map((j) => j.event.payload.day)).toEqual([7, 30, 60, 90]);
    expect(jobs.map((j) => j.startAfter.toISOString())).toEqual(
      [7, 30, 60, 90].map((d) => dueAt(d).toISOString()),
    );
    expect(jobs.every((j) => j.event.payload.employeeId === employeeId)).toBe(true);
    // Nothing is opened until its day comes.
    expect(await checkIns()).toHaveLength(0);
  });

  it('schedules nothing new when EmployeeCreated arrives again, same event or another', async () => {
    const first = created();
    await schedule(first);
    await schedule(first);
    await schedule(created());
    await Promise.all([schedule(created()), schedule(created())]);
    expect(await dueJobs()).toHaveLength(4);
  });

  it('drops the days that have already passed', async () => {
    x.w.now = new Date(dueAt(30).getTime() + 1000);
    await schedule();
    expect((await dueJobs()).map((j) => j.event.payload.day).sort((a, b) => a - b)).toEqual([60, 90]);
  });

  it('opens a check-in once per day, mails the employee once and queues its close', async () => {
    await schedule();
    const e = dueEvent(7, dueAt(7));
    await open(e);
    await open(e);
    // Two different events for the same day, even at the same moment, still make one row.
    await Promise.all([open(dueEvent(7, dueAt(7))), open(dueEvent(7, dueAt(7)))]);
    const rows = await checkIns();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ day: 7, status: 'open', employee_id: employeeId });
    const mails = await x.emails('checkin_due');
    expect(mails).toHaveLength(1);
    expect(mails[0]!.idempotency_key).toBe(`checkin_due:${rows[0]!.id}`);
    const closes = await x.queued('CheckInClosed');
    expect(closes).toHaveLength(1);
    expect(new Date(closes[0]!.start_after as string).toISOString()).toBe(
      new Date(dueAt(7).getTime() + 7 * DAY).toISOString(),
    );
  });

  it('does nothing for an employee that does not exist', async () => {
    await open(
      makeEvent(
        'CheckInDue',
        SYSTEM,
        { employeeId: '00000000-0000-4000-8000-0000000000ff', day: 7, dueAt: dueAt(7).toISOString() },
        x.clock,
      ),
    );
    expect(await checkIns()).toHaveLength(0);
  });
});
