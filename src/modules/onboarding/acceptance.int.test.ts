import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import type { Result } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { ADMIN, CAND, CAND2, createWorld, HR, SYS, U, type World } from '../../../tests/helpers/onboarding';

let t: TestDb;
let rt: JobsRuntime;
let x: World;
const JOB2 = U(902);
const JOB3 = U(903);

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  x = createWorld(t, rt);
  rt.registerHandler(
    'test.sink',
    ['OfferApproved', 'OfferExpiryDue', 'OfferAccepted', 'OfferDeclined', 'EmployeeCreated'],
    async () => {},
  );
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(() => x.reset());

const O = () => x.onboarding.offers;
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const reasonOf = (r: Result<unknown>) => (r.ok ? null : r.error.details?.reason);
const accept = (offerId: string, fullName = 'Rahim Uddin', user = CAND) =>
  O().accept(user, { offerId, fullName, ip: '203.0.113.9' });
const employees = () => x.rows(sql`SELECT * FROM onboarding.employees`);

/** Nothing the accept would have written exists. */
async function untouched(applicationId: string, offerId: string) {
  expect((await x.offerRows()).find((o) => o.id === offerId)!.status).toBe('approved');
  expect(await x.statusOf(applicationId)).toBe('offered');
  expect(await employees()).toHaveLength(0);
  expect(await x.emails('onboarding_welcome')).toHaveLength(0);
  expect(await x.auditRows('offer.accepted')).toHaveLength(0);
}

describe('accept', () => {
  it('stores the proof, hires, creates one employee and sends one welcome mail', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    const r = await accept(offerId, '  rahim  uddin ');
    expect(r.ok).toBe(true);
    const [o] = await x.offerRows();
    expect(o).toMatchObject({
      status: 'accepted',
      accept_name: '  rahim  uddin ',
      accept_ip: '203.0.113.9',
      letter_version: 'offer-letter-v1',
    });
    expect(new Date(o!.accepted_at as string)).toEqual(x.w.now);
    expect(await x.statusOf(applicationId)).toBe('hired');
    const emps = await employees();
    expect(emps).toHaveLength(1);
    expect(emps[0]).toMatchObject({
      user_id: CAND.id,
      application_id: applicationId,
      offer_id: offerId,
      access_level: 3,
      position_title: 'Medical Officer',
      location: 'Dhaka',
      reporting_manager_name: 'Karim Hasan',
    });
    expect(r.ok && r.value.employeeId).toBe(emps[0]!.id);
    expect((await x.emails('onboarding_welcome')).map((e) => e.idempotency_key)).toEqual([
      `onboarding_welcome:${offerId}`,
    ]);
    const audit = await x.auditRows('offer.accepted');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.data).toEqual({ offerId, applicationId });
    expect(await x.queued('OfferAccepted')).toHaveLength(1);
    // One event, one job per handler listening (the test sink and the check-in scheduler).
    const created = await x.queued('EmployeeCreated');
    expect(new Set(created.map((r) => (r.data as { id: string }).id)).size).toBe(1);
    expect(created).toHaveLength(2);
  });

  it('refuses another candidate, staff and a malformed id', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    await x.seedApp('submitted', CAND2.id, 'Someone Else', JOB2);
    expect(code(await accept(offerId, 'Rahim Uddin', CAND2))).toBe('not_found');
    expect(code(await accept(offerId, 'Rahim Uddin', HR))).toBe('forbidden');
    expect(code(await accept('nope'))).toBe('not_found');
    await untouched(applicationId, offerId);
  });

  it.each([
    ['wrong name', 'Rahim Udin'],
    ['empty name', ''],
    ['blank name', '   '],
  ])('refuses a %s and withdraws nothing', async (_n, name) => {
    const { applicationId, offerId } = await x.approvedOffer();
    const other = await x.seedApp('screening', CAND.id, 'Rahim Uddin', JOB2);
    expect(code(await accept(offerId, name))).toBe('validation_failed');
    await untouched(applicationId, offerId);
    expect(await x.statusOf(other)).toBe('screening');
  });

  it('refuses at expires_at even though the expiry job has not run', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    x.w.now = new Date(x.w.now.getTime() + 7 * 86_400_000);
    const r = await accept(offerId);
    expect(code(r)).toBe('conflict');
    expect(reasonOf(r)).toBe('offer_expired');
    await untouched(applicationId, offerId);
  });

  it('accepts one millisecond before expiry', async () => {
    const { offerId } = await x.approvedOffer();
    x.w.now = new Date(x.w.now.getTime() + 7 * 86_400_000 - 1);
    expect(code(await accept(offerId))).toBe('ok');
  });

  it('refuses when the position title changed after approval', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    x.w.position.titleEn = 'Senior Medical Officer';
    const r = await accept(offerId);
    expect(reasonOf(r)).toBe('letter_changed');
    expect(code(r)).toBe('conflict');
    await untouched(applicationId, offerId);
  });

  it('refuses when the name on file changed after approval', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    await t.db.execute(sql`UPDATE pipeline.candidates SET full_name = 'Rahim Uddin Khan'`);
    expect(reasonOf(await accept(offerId, 'Rahim Uddin Khan'))).toBe('letter_changed');
    await untouched(applicationId, offerId);
  });

  it('refuses when no name is on file', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    await t.db.execute(sql`UPDATE pipeline.candidates SET full_name = ''`);
    const r = await accept(offerId, '');
    expect(code(r)).toBe('validation_failed');
    await untouched(applicationId, offerId);
    expect(reasonOf(await accept(offerId, 'x'))).toBe('name_unavailable');
  });

  it('withdraws the same person\u2019s other live applications in the same transaction', async () => {
    const { offerId } = await x.approvedOffer();
    const other = await x.seedApp('screening', CAND.id, 'Rahim Uddin', JOB2);
    const other2 = await x.seedApp('viva_invited', CAND.id, 'Rahim Uddin', JOB3);
    expect(code(await accept(offerId))).toBe('ok');
    expect(await x.statusOf(other)).toBe('withdrawn');
    expect(await x.statusOf(other2)).toBe('withdrawn');
    const moved = await x.queued('ApplicationTransitioned');
    const withdrawn = moved.filter((m) => (m.data as { payload: { to: string } }).payload.to === 'withdrawn');
    expect(withdrawn).toHaveLength(2);
  });

  it('skips an application that became terminal after it was listed, and still accepts', async () => {
    const { offerId } = await x.approvedOffer();
    const other = await x.seedApp('screening', CAND.id, 'Rahim Uddin', JOB2);
    const real = x.pipeline.openApplicationIds.bind(x.pipeline);
    const spy = vi.spyOn(x.pipeline, 'openApplicationIds').mockImplementation(async (...a) => {
      const ids = await real(...a);
      await t.db.execute(sql`UPDATE pipeline.applications SET status = 'not_selected' WHERE id = ${other}`);
      return ids;
    });
    try {
      expect(code(await accept(offerId))).toBe('ok');
    } finally {
      spy.mockRestore();
    }
    expect(await x.statusOf(other)).toBe('not_selected');
  });

  it('refuses a second acceptance by a person who is already an employee', async () => {
    const first = await x.approvedOffer();
    expect(code(await accept(first.offerId))).toBe('ok');
    const second = await x.approvedOffer(CAND.id, 'Rahim Uddin', JOB2);
    const r = await accept(second.offerId);
    expect(code(r)).toBe('conflict');
    expect(reasonOf(r)).toBe('already_employee');
    expect((await x.offerRows()).find((o) => o.id === second.offerId)!.status).toBe('approved');
    expect(await x.statusOf(second.applicationId)).toBe('offered');
    expect(await employees()).toHaveLength(1);
  });

  it('accepts once when two offers of one person are accepted at the same time', async () => {
    const a = await x.approvedOffer();
    const b = await x.approvedOffer(CAND.id, 'Rahim Uddin', JOB2);
    const results = await Promise.all([accept(a.offerId), accept(b.offerId)]);
    expect(results.map(code).sort()).toEqual(['conflict', 'ok']);
    expect(await employees()).toHaveLength(1);
    expect(await x.emails('onboarding_welcome')).toHaveLength(1);
  });

  it('accepts once when accepted twice, one after the other or together', async () => {
    const { offerId } = await x.approvedOffer();
    expect(code(await accept(offerId))).toBe('ok');
    expect(code(await accept(offerId))).toBe('conflict');
    expect(await employees()).toHaveLength(1);
    await x.reset();
    const again = await x.approvedOffer();
    const results = await Promise.all([accept(again.offerId), accept(again.offerId)]);
    expect(results.map(code).sort()).toEqual(['conflict', 'ok']);
    expect(await employees()).toHaveLength(1);
    expect(await x.emails('onboarding_welcome')).toHaveLength(1);
  });

  it('lets exactly one of accept and decline win, consistently', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    const results = await Promise.all([accept(offerId), O().decline(CAND, { offerId })]);
    expect(results.map(code).sort()).toEqual(['conflict', 'ok']);
    const [o] = await x.offerRows();
    const status = await x.statusOf(applicationId);
    expect([o!.status, status]).toEqual(
      o!.status === 'accepted' ? ['accepted', 'hired'] : ['declined', 'offer_declined'],
    );
    expect(await employees()).toHaveLength(o!.status === 'accepted' ? 1 : 0);
  });

  it('is one transaction: a publisher that throws on EmployeeCreated leaves nothing (O4, O5)', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    const other = await x.seedApp('screening', CAND.id, 'Rahim Uddin', JOB2);
    x.w.failOn = 'EmployeeCreated';
    await expect(accept(offerId)).rejects.toThrow();
    x.w.failOn = null;
    await untouched(applicationId, offerId);
    expect(await x.statusOf(other)).toBe('screening');
  });

  it('hired is reachable only through the guard', async () => {
    const { applicationId } = await x.approvedOffer();
    const r = await x.pipeline.transition({
      applicationId,
      event: 'accept_offer',
      actor: { type: 'candidate', id: CAND.id },
    });
    expect(code(r)).toBe('forbidden');
    expect(await x.statusOf(applicationId)).toBe('offered');
  });
});

describe('decline', () => {
  it('declines once, with an audit row and an event', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    expect(code(await O().decline(CAND, { offerId }))).toBe('ok');
    expect((await x.offerRows())[0]).toMatchObject({ status: 'declined', closed_by: CAND.id });
    expect(await x.statusOf(applicationId)).toBe('offer_declined');
    expect(await x.auditRows('offer.declined')).toHaveLength(1);
    expect(await x.queued('OfferDeclined')).toHaveLength(1);
    expect(code(await O().decline(CAND, { offerId }))).toBe('conflict');
    expect(code(await accept(offerId))).toBe('conflict');
  });

  it('refuses at expires_at even though the expiry job has not run (decline)', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    x.w.now = new Date(x.w.now.getTime() + 7 * 86_400_000);
    const r = await O().decline(CAND, { offerId });
    expect(code(r)).toBe('conflict');
    expect(reasonOf(r)).toBe('offer_expired');
    await untouched(applicationId, offerId);
  });

  it('refuses another candidate, staff and a bad id; and refuses after accept', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    await x.seedApp('submitted', CAND2.id, 'Someone Else', JOB2);
    expect(code(await O().decline(CAND2, { offerId }))).toBe('not_found');
    expect(code(await O().decline(SYS, { offerId }))).toBe('forbidden');
    expect(code(await O().decline(CAND, { offerId: 'nope' }))).toBe('not_found');
    expect(await x.statusOf(applicationId)).toBe('offered');
    await accept(offerId);
    expect(code(await O().decline(CAND, { offerId }))).toBe('conflict');
    expect(await x.statusOf(applicationId)).toBe('hired');
  });
});

describe('candidate views', () => {
  it('shows an approved offer with the letter in the candidate locale, and an accepted one', async () => {
    const { offerId } = await x.approvedOffer();
    const r = await O().getForCandidate(CAND, offerId);
    expect(r.ok && r.value.letter.rows.map((x) => x.value)).toContain('30000');
    expect(r.ok && r.value.letter.heading).toBe('Offer of employment');
    expect(r.ok && r.value.letterVersion).toBe('offer-letter-v1');
    await accept(offerId);
    const after = await O().getForCandidate(CAND, offerId);
    expect(after.ok && after.value.offer.status).toBe('accepted');
  });

  it('still shows the accepted offer once the role has become employee', async () => {
    const { offerId } = await x.approvedOffer();
    await accept(offerId);
    const employee = { ...CAND, role: 'employee' } as typeof CAND;
    const r = await O().getForCandidate(employee, offerId);
    expect(r.ok && r.value.offer.status).toBe('accepted');
    const mine = await O().myOffers(employee);
    expect(mine.ok && mine.value).toHaveLength(1);
    expect(code(await O().accept(employee, { offerId, fullName: 'Rahim Uddin', ip: null }))).toBe(
      'forbidden',
    );
  });

  it('hides a draft and a withdrawn offer, other candidates, and staff', async () => {
    const draftApp = await x.seedApp('selected');
    const d = await O().draft(HR, {
      applicationId: draftApp,
      salary: 30000,
      joiningDate: '2027-01-15',
      location: 'Dhaka',
      reportingManagerName: 'K',
      reportingManagerEmail: 'k@example.test',
    });
    const draftId = d.ok ? d.value.id : '';
    expect(code(await O().getForCandidate(CAND, draftId))).toBe('not_found');
    await O().withdraw(HR, { offerId: draftId, reason: '' });
    expect(code(await O().getForCandidate(CAND, draftId))).toBe('not_found');
    await x.reset();
    const { offerId } = await x.approvedOffer();
    await x.seedApp('submitted', CAND2.id, 'Someone Else', JOB2);
    expect(code(await O().getForCandidate(CAND2, offerId))).toBe('not_found');
    expect(code(await O().getForCandidate(ADMIN, offerId))).toBe('forbidden');
    expect(code(await O().getForCandidate(CAND, 'nope'))).toBe('not_found');
  });

  it('lists only the caller\u2019s own offers, and only those a candidate may see', async () => {
    const mine = await x.approvedOffer();
    await x.approvedOffer(CAND2.id, 'Someone Else', JOB2);
    await x.seedApp('selected', CAND.id, 'Rahim Uddin', JOB3);
    const r = await O().myOffers(CAND);
    expect(r.ok && r.value).toEqual([
      { offerId: mine.offerId, applicationId: mine.applicationId, status: 'approved' },
    ]);
  });
});
