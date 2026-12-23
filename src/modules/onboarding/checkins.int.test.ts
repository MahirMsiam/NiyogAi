import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { renderTemplate, type TemplateId } from '@/modules/notify';
import type { Result } from '@/shared/kernel';
import { createJobsRuntime, makeEvent, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import {
  ADMIN,
  ADMIN2,
  CAND,
  CAND2,
  createWorld,
  EMP,
  EMP2,
  HR,
  PANEL,
  SYS,
  type World,
} from '../../../tests/helpers/onboarding';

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

  it('records a CheckInDue delivered after its window as missed, with no mail and no close job', async () => {
    x.w.now = new Date(dueAt(7).getTime() + 7 * DAY + 1000);
    await open(dueEvent(7, dueAt(7)));
    expect(await checkIns()).toMatchObject([{ day: 7, status: 'missed' }]);
    expect((await x.auditRows('checkin.missed')).map((r) => r.data)).toEqual([
      expect.objectContaining({ day: 7, checkInId: (await checkIns())[0]!.id }),
    ]);
    expect(await x.emails('checkin_due')).toHaveLength(0);
    expect(await x.queued('CheckInClosed')).toHaveLength(0);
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

// ---- Answering, the band and the alert (P4, P5, P6) ----

const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const reason = (r: Result<unknown>) => (r.ok ? '' : String(r.error.details?.reason ?? ''));
const C = () => x.onboarding.checkIns;
const LOW = [4, 4, 4, 4];
const HIGH = [1, 2, 1, 2];

/** Opens the check-in for `day` and moves the clock one hour past its due time. */
async function opened(day = 7, forEmployee = employeeId): Promise<string> {
  const at = dueAt(day);
  await open(
    makeEvent('CheckInDue', SYSTEM, { employeeId: forEmployee, day, dueAt: at.toISOString() }, x.clock),
  );
  x.w.now = new Date(at.getTime() + 3_600_000);
  const rows = await x.rows(
    sql`SELECT id FROM onboarding.check_ins WHERE employee_id = ${forEmployee} AND day = ${day}`,
  );
  return String(rows[0]!.id);
}
const row = async (id: string) =>
  (await x.rows(sql`SELECT * FROM onboarding.check_ins WHERE id = ${id}`))[0]!;
const answerOk = async (id: string, answers: number[] = LOW) => {
  const r = await C().answer(EMP, id, { answers, understood: true });
  if (!r.ok) throw r.error;
  return r.value;
};
const riskEvents = async () =>
  (await x.queued('CheckInRiskHigh')).map((r) => r.data as DomainEvent<{ checkInId: string }>);
const alertMails = () =>
  x.rows(
    sql`SELECT "to", locale, data, idempotency_key FROM notify.emails WHERE template = 'checkin_alert' ORDER BY "to"`,
  );
const raise = (checkInId: string) =>
  rt.deliver(
    'onboarding.checkin_alert',
    makeEvent('CheckInRiskHigh', SYSTEM, { checkInId, employeeId, day: 7 }, x.clock),
  );

describe('answering a check-in (P4)', () => {
  it('stores the answers, score, band, rules version and notice, and audits the band only', async () => {
    const id = await opened();
    const v = await answerOk(id, [5, 4, 3, 4]);
    // Only the id and the status: the idempotency table keeps this body and is never purged.
    expect(v).toEqual({ id, status: 'answered' });
    expect((await row(id)).answers).toEqual([5, 4, 3, 4]);
    expect(await row(id)).toMatchObject({
      status: 'answered',
      band: 'low',
      score: '4.00',
      notice_version: 'checkin-notice.v1',
    });
    expect(String((await row(id)).rules_version)).toMatch(/^checkin\.v1:/);
    const audit = await x.auditRows('checkin.answered');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.data).toEqual({ checkInId: id, employeeId, day: 7, band: 'low' });
    expect(await riskEvents()).toHaveLength(0);
  });

  it('refuses a second answer, an answer after missed and an answer after the window', async () => {
    const id = await opened();
    await answerOk(id);
    const again = await C().answer(EMP, id, { answers: [1, 1, 1, 1], understood: true });
    expect([code(again), reason(again)]).toEqual(['conflict', 'already_answered']);
    expect((await row(id)).answers).toEqual(LOW);

    const missed = await opened(30);
    await rt.deliver(
      'onboarding.checkin_closed',
      makeEvent('CheckInClosed', SYSTEM, { checkInId: missed }, x.clock),
    );
    const late = await C().answer(EMP, missed, { answers: LOW, understood: true });
    expect([code(late), reason(late)]).toEqual(['conflict', 'closed']);

    // The close job may run late: the window itself closes the check-in.
    const slow = await opened(60);
    x.w.now = new Date(dueAt(60).getTime() + 7 * DAY + 1000);
    expect(reason(await C().answer(EMP, slow, { answers: LOW, understood: true }))).toBe('closed');
    expect((await row(slow)).status).toBe('open');
  });

  it('refuses answers that are out of range, the wrong count or not integers, and stores nothing', async () => {
    const id = await opened();
    for (const bad of [
      [1, 2, 3],
      [1, 2, 3, 4, 5],
      [0, 1, 1, 1],
      [1, 1, 1, 6],
      [1, 1, 1, 2.5],
      ['1', 1, 1, 1],
      null,
      'x',
    ])
      expect(code(await C().answer(EMP, id, { answers: bad, understood: true }))).toBe('validation_failed');
    expect((await row(id)).status).toBe('open');
    expect(await x.auditRows('checkin.answered')).toHaveLength(0);
  });

  it("gives another employee's check-in the same answer as one that does not exist", async () => {
    await x.hire(CAND2, 'Salma Akter');
    const id = await opened();
    expect(code(await C().answer(EMP2, id, { answers: LOW, understood: true }))).toBe('not_found');
    expect(code(await C().getMine(EMP2, id))).toBe('not_found');
    const none = '00000000-0000-4000-8000-0000000000ee';
    expect(code(await C().answer(EMP, none, { answers: LOW, understood: true }))).toBe('not_found');
    expect(code(await C().answer(EMP, 'not-a-uuid', { answers: LOW, understood: true }))).toBe('not_found');
    expect((await row(id)).status).toBe('open');
  });

  it('refuses everyone who is not the employee', async () => {
    const id = await opened();
    for (const who of [HR, ADMIN, PANEL, SYS, CAND])
      expect(code(await C().answer(who, id, { answers: LOW, understood: true }))).toBe('forbidden');
    expect((await row(id)).status).toBe('open');
  });

  it('needs the "I understand" tick before the first answer only (P6)', async () => {
    const first = await opened(7);
    const g = await C().getMine(EMP, first);
    expect(g.ok && g.value.noticeRequired).toBe(true);
    const r = await C().answer(EMP, first, { answers: LOW });
    expect([code(r), reason(r)]).toEqual(['validation_failed', 'notice_required']);
    expect(code(await C().answer(EMP, first, { answers: LOW, understood: 'yes' }))).toBe('validation_failed');
    expect((await row(first)).status).toBe('open');
    await answerOk(first);

    const second = await opened(30);
    const g2 = await C().getMine(EMP, second);
    expect(g2.ok && g2.value.noticeRequired).toBe(false);
    expect(code(await C().answer(EMP, second, { answers: LOW }))).toBe('ok');
    expect((await row(second)).notice_version).toBeNull();
  });

  it('asks again when the notice text is a newer version than the one ticked', async () => {
    const first = await opened(7);
    await answerOk(first);
    await x.rows(
      sql`UPDATE onboarding.check_ins SET notice_version = 'checkin-notice.v0' WHERE id = ${first}`,
    );
    const second = await opened(30);
    const g = await C().getMine(EMP, second);
    expect(g.ok && g.value.noticeRequired).toBe(true);
    expect(reason(await C().answer(EMP, second, { answers: LOW }))).toBe('notice_required');
  });

  it('the employee sees their own history, with no score and no band', async () => {
    await opened(7);
    await answerOk((await checkIns())[0]!.id as string);
    const mine = await C().listMine(EMP);
    expect(mine.ok && mine.value).toHaveLength(1);
    expect(Object.keys(mine.ok ? mine.value[0]! : {}).sort()).toEqual([
      'answeredAt',
      'answers',
      'day',
      'dueAt',
      'id',
      'status',
    ]);
    expect(code(await C().listMine(CAND))).toBe('forbidden');
    expect(code(await C().listMine(HR))).toBe('forbidden');
  });
});

describe('the band (P5)', () => {
  it('a low answer to "I see myself here" makes it high, whatever the mean', async () => {
    const id = await opened();
    await answerOk(id, [5, 5, 4, 2]);
    expect(await row(id)).toMatchObject({ band: 'high', score: '4.00' });
  });

  it('medium and low raise nothing', async () => {
    const a = await opened(7);
    await answerOk(a, [3, 3, 4, 3]);
    expect((await row(a)).band).toBe('medium');
    const b = await opened(30);
    await answerOk(b, [4, 4, 4, 4]);
    expect((await row(b)).band).toBe('low');
    expect(await riskEvents()).toHaveLength(0);
    await raise(a);
    await raise(b);
    expect(await alertMails()).toHaveLength(0);
  });

  it('reads the thresholds frozen with the job, and falls back to defaults when they are missing', async () => {
    x.w.rules = { checkInHighBelow: 3.5, checkInMediumBelow: 4.5, checkInLeaveAtMost: 1 };
    const a = await opened(7);
    await answerOk(a, [3, 3, 3, 3]);
    expect((await row(a)).band).toBe('high');
    x.w.rules = { checkInHighBelow: undefined, checkInMediumBelow: undefined, checkInLeaveAtMost: undefined };
    const b = await opened(30);
    await answerOk(b, [3, 3, 3, 3]);
    expect((await row(b)).band).toBe('medium');
  });
});

describe('the alert (P5, P6)', () => {
  it('a high answer queues CheckInRiskHigh in the same transaction as the answer', async () => {
    const id = await opened();
    x.w.failOn = 'CheckInRiskHigh';
    await expect(C().answer(EMP, id, { answers: HIGH, understood: true })).rejects.toThrow(/publisher down/);
    expect((await row(id)).status).toBe('open');
    expect(await x.auditRows('checkin.answered')).toHaveLength(0);
    x.w.failOn = null;
    await answerOk(id, HIGH);
    const events = await riskEvents();
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ checkInId: id });
  });

  it('mails the manager and every hr_admin once, however often the event is delivered', async () => {
    const id = await opened();
    await answerOk(id, HIGH);
    const e = (await riskEvents())[0]!;
    await rt.deliver('onboarding.checkin_alert', e);
    await rt.deliver('onboarding.checkin_alert', e);
    await raise(id);
    await Promise.all([raise(id), raise(id)]);
    const mails = await alertMails();
    expect(mails.map((m) => m.to)).toEqual([ADMIN.email, ADMIN2.email, 'karim@example.test']);
    expect(mails.map((m) => m.idempotency_key)).toEqual(
      [ADMIN.email, ADMIN2.email, 'karim@example.test'].map((a) => `checkin_alert:${id}:${a}`),
    );
    expect((await row(id)).alert_sent_at).not.toBeNull();
    expect(await x.auditRows('checkin.alert_sent')).toHaveLength(1);
  });

  it('mails one address once when the manager is also an hr_admin, whatever the letter case', async () => {
    await x.rows(
      sql`UPDATE onboarding.employees SET reporting_manager_email = ${ADMIN.email.toUpperCase()} WHERE id = ${employeeId}`,
    );
    const id = await opened();
    await answerOk(id, HIGH);
    await raise(id);
    expect((await alertMails()).map((m) => m.to)).toEqual([ADMIN.email, ADMIN2.email]);
  });

  it('carries the name and the day, and none of the answers, the score or the band', async () => {
    const id = await opened();
    await answerOk(id, HIGH);
    await raise(id);
    const mails = await alertMails();
    expect(mails).toHaveLength(3);
    for (const m of mails) {
      expect(m.data).toEqual({ employeeName: 'Rahim Uddin', day: '7' });
      const mail = renderTemplate(
        'checkin_alert' as TemplateId,
        m.locale as 'bn' | 'en',
        m.data as Record<string, string>,
      );
      const all = `${mail.subject}\n${mail.text}\n${mail.html}`;
      expect(all).toContain('Rahim Uddin');
      // The score and the answers are 1.50 / [1,2,1,2]; the day is "7", so single digits prove nothing.
      for (const leak of ['1.5', '[1,2,1,2]', '1,2,1,2', '1, 2, 1, 2', 'high', 'High', 'band', 'score'])
        expect(all).not.toContain(leak);
    }
  });

  it('sends nothing for a missed check-in, and the close job leaves an answered one alone', async () => {
    const missed = await opened(7);
    const answered = await opened(30);
    await answerOk(answered, LOW);
    const close = (id: string) =>
      rt.deliver('onboarding.checkin_closed', makeEvent('CheckInClosed', SYSTEM, { checkInId: id }, x.clock));
    await close(missed);
    await close(answered);
    expect((await row(missed)).status).toBe('missed');
    expect((await row(answered)).status).toBe('answered');
    expect(await x.auditRows('checkin.missed')).toHaveLength(1);
    await raise(missed);
    expect(await alertMails()).toHaveLength(0);
    expect(await riskEvents()).toHaveLength(0);
  });
});

describe('the HR follow-up list (P5)', () => {
  it('lists name, day and band, and carries no answers and no score', async () => {
    const high = await opened(7);
    await answerOk(high, HIGH);
    const low = await opened(30);
    await answerOk(low, LOW);
    const r = await C().listForStaff(ADMIN, { band: 'high' });
    expect(r.ok && r.value).toHaveLength(1);
    const item = r.ok ? r.value[0]! : null;
    expect(item).toMatchObject({ id: high, day: 7, band: 'high', employeeName: 'Rahim Uddin' });
    expect(Object.keys(item!).sort()).toEqual(['answeredAt', 'band', 'day', 'employeeName', 'id']);
    expect(JSON.stringify(r)).not.toMatch(/answers|score/);
    const dflt = await C().listForStaff(HR);
    expect(dflt.ok && dflt.value.map((c) => c.id)).toEqual([high]);
    const lows = await C().listForStaff(HR, { band: 'low' });
    expect(lows.ok && lows.value.map((c) => c.id)).toEqual([low]);
  });

  it('is for HR only, and refuses an unknown band', async () => {
    for (const who of [PANEL, SYS, CAND, EMP]) expect(code(await C().listForStaff(who))).toBe('forbidden');
    expect(code(await C().listForStaff(HR, { band: 'severe' }))).toBe('validation_failed');
  });
});
