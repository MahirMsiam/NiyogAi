import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM, type Result } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import {
  ADMIN,
  ADMIN2,
  CAND,
  createWorld,
  HR,
  HR2,
  PANEL,
  SYS,
  type World,
} from '../../../tests/helpers/onboarding';
import { letterSha256 } from './domain/letter';

let t: TestDb;
let rt: JobsRuntime;
let x: World;

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  x = createWorld(t, rt);
  // publish() only enqueues for registered handler types.
  rt.registerHandler('test.sink', ['OfferApproved', 'OfferExpiryDue'], async () => {});
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(() => x.reset());

const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const reasonOf = (r: Result<unknown>) => (r.ok ? null : r.error.details?.reason);
const SENTINEL = 'SENTINEL-withdrawal-reason';
const input = (applicationId: string, over: Record<string, unknown> = {}) => ({
  applicationId,
  salary: 30000,
  joiningDate: '2027-01-15',
  location: 'Dhaka',
  reportingManagerName: 'Karim Hasan',
  reportingManagerEmail: 'karim@example.test',
  ...over,
});
const O = () => x.onboarding.offers;
async function drafted(user = HR) {
  const applicationId = await x.seedApp('selected');
  const r = await O().draft(user, input(applicationId));
  if (!r.ok) throw r.error;
  return { applicationId, offer: r.value };
}
async function approved() {
  const d = await drafted();
  const r = await O().approve(ADMIN, { offerId: d.offer.id, expectedVersion: d.offer.version });
  if (!r.ok) throw r.error;
  return { ...d, offer: r.value };
}
const auditText = async (needle: string) =>
  x.rows(sql`SELECT 1 FROM trust.audit_log WHERE data::text LIKE ${`%${needle}%`}`);

describe('draft', () => {
  it.each([
    ['hr_recruiter', HR],
    ['hr_admin', ADMIN],
  ])('%s drafts for a selected application', async (_n, user) => {
    const { offer, applicationId } = await drafted(user);
    expect(offer).toMatchObject({ status: 'draft', salary: 30000, applicationId, version: 1 });
    expect(await x.statusOf(applicationId)).toBe('selected');
  });

  it.each([
    ['panel', PANEL],
    ['candidate', CAND],
    ['sys_admin', SYS],
  ])('refuses %s', async (_n, user) => {
    const id = await x.seedApp('selected');
    expect(code(await O().draft(user, input(id)))).toBe('forbidden');
    expect(await x.offerRows()).toHaveLength(0);
  });

  it('refuses an application that is not selected, and unknown or malformed ids', async () => {
    const id = await x.seedApp('viva_scheduled');
    expect(code(await O().draft(HR, input(id)))).toBe('conflict');
    expect(code(await O().draft(HR, input('00000000-0000-4000-8000-0000000fffff')))).toBe('not_found');
    expect(code(await O().draft(HR, input('not-a-uuid')))).toBe('not_found');
  });

  it.each([
    ['salary above the band', { salary: 35001 }],
    ['salary below the band', { salary: 27999 }],
    ['zero salary', { salary: 0 }],
    ['fractional salary', { salary: 30000.5 }],
    ['joining date today', { joiningDate: '2026-12-20' }],
    ['joining date in the past', { joiningDate: '2026-12-01' }],
    ['malformed date', { joiningDate: '15/01/2027' }],
    ['impossible date', { joiningDate: '2027-02-30' }],
    ['bad manager email', { reportingManagerEmail: 'not-an-email' }],
    ['empty location', { location: '  ' }],
  ])('rejects %s and stores nothing', async (_n, over) => {
    const id = await x.seedApp('selected');
    expect(code(await O().draft(HR, input(id, over)))).toBe('validation_failed');
    expect(await x.offerRows()).toHaveLength(0);
  });

  it('accepts the band edges', async () => {
    for (const salary of [28000, 35000]) {
      const id = await x.seedApp('selected');
      expect(code(await O().draft(HR, input(id, { salary })))).toBe('ok');
      await x.reset();
    }
  });

  it('refuses a second open draft, even two at once', async () => {
    const { applicationId } = await drafted();
    expect(code(await O().draft(HR2, input(applicationId)))).toBe('conflict');
    await x.reset();
    const id = await x.seedApp('selected');
    const results = await Promise.all([O().draft(HR, input(id)), O().draft(HR2, input(id))]);
    expect(results.map(code).sort()).toEqual(['conflict', 'ok']);
    expect(await x.offerRows()).toHaveLength(1);
  });

  it('writes one audit row holding ids only', async () => {
    const { offer, applicationId } = await drafted();
    const rows = await x.auditRows('offer.drafted');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toEqual({ offerId: offer.id, applicationId });
    expect(JSON.stringify(rows[0]!.data)).not.toContain('30000');
  });
});

describe('approve', () => {
  it('approves, freezes the letter, moves the application and queues the mail and the jobs', async () => {
    const { offer, applicationId } = await drafted();
    const r = await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 });
    expect(r.ok).toBe(true);
    const expires = new Date(x.w.now.getTime() + 7 * 86_400_000);
    const [row] = await x.offerRows();
    expect(row).toMatchObject({ status: 'approved', approved_by: ADMIN.id, version: 2 });
    expect(new Date(row!.expires_at as string)).toEqual(expires);
    expect(row!.letter_version).toBe('offer-letter-v1');
    expect(row!.letter_sha256).toBe(
      letterSha256({
        candidateName: 'Rahim Uddin',
        positionTitleBn: x.w.position.titleBn,
        positionTitleEn: x.w.position.titleEn,
        salary: 30000,
        joiningDate: '2027-01-15',
        location: 'Dhaka',
        reportingManagerName: 'Karim Hasan',
        reportingManagerEmail: 'karim@example.test',
        expiresAt: expires,
      }),
    );
    expect(await x.statusOf(applicationId)).toBe('offered');
    expect((await x.emails('offer_ready')).map((e) => e.idempotency_key)).toEqual([
      `offer_ready:${offer.id}`,
    ]);
    expect(await x.queued('OfferApproved')).toHaveLength(1);
    const [expiry] = await x.queued('OfferExpiryDue');
    expect(new Date(expiry!.start_after as string)).toEqual(expires);
    expect((expiry!.data as { payload: unknown }).payload).toEqual({
      offerId: offer.id,
      applicationId,
      expiresAt: expires.toISOString(),
    });
    expect(await x.auditRows('offer.approved')).toHaveLength(1);
  });

  it('refuses at approval when the joining date has passed since the draft', async () => {
    const { offer, applicationId } = await drafted();
    x.w.now = new Date('2027-01-15T12:00:00.000Z');
    const r = await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 });
    expect(code(r)).toBe('validation_failed');
    expect(reasonOf(r)).toBe('joining_date_passed');
    expect(await x.statusOf(applicationId)).toBe('selected');
    expect((await x.offerRows())[0]!.status).toBe('draft');
  });

  it('uses the configured expiry days', async () => {
    x.w.expiryDays = 3;
    const { offer } = await drafted();
    const r = await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 });
    expect(r.ok && r.value.expiresAt).toEqual(new Date(x.w.now.getTime() + 3 * 86_400_000));
  });

  it('refuses the drafter approving their own draft (service)', async () => {
    const { offer, applicationId } = await drafted(ADMIN);
    const r = await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 });
    expect(code(r)).toBe('forbidden');
    expect(reasonOf(r)).toBe('self_approval');
    expect(await x.statusOf(applicationId)).toBe('selected');
    expect((await x.offerRows())[0]!.status).toBe('draft');
  });

  it.each([
    ['hr_recruiter', HR2],
    ['panel', PANEL],
    ['candidate', CAND],
    ['sys_admin', SYS],
  ])('refuses %s', async (_n, user) => {
    const { offer, applicationId } = await drafted();
    expect(code(await O().approve(user, { offerId: offer.id, expectedVersion: 1 }))).toBe('forbidden');
    expect(await x.statusOf(applicationId)).toBe('selected');
  });

  it('refuses when the band no longer holds the salary', async () => {
    const { offer, applicationId } = await drafted();
    x.w.position.salaryMax = 29000;
    expect(code(await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 }))).toBe(
      'validation_failed',
    );
    expect((await x.offerRows())[0]!.status).toBe('draft');
    expect(await x.statusOf(applicationId)).toBe('selected');
  });

  it('refuses a stale version, an unknown offer and a second approval', async () => {
    const { offer } = await drafted();
    expect(code(await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 7 }))).toBe(
      'conflict_version',
    );
    expect(code(await O().approve(ADMIN, { offerId: 'nope', expectedVersion: 1 }))).toBe('not_found');
    expect(code(await O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 }))).toBe('ok');
    expect(code(await O().approve(ADMIN2, { offerId: offer.id, expectedVersion: 1 }))).toBe('conflict');
    expect(await x.emails('offer_ready')).toHaveLength(1);
  });

  it('is one transaction: a publisher that throws leaves nothing behind (O5)', async () => {
    const { offer, applicationId } = await drafted();
    x.w.failOn = 'OfferApproved';
    await expect(O().approve(ADMIN, { offerId: offer.id, expectedVersion: 1 })).rejects.toThrow();
    x.w.failOn = null;
    expect((await x.offerRows())[0]).toMatchObject({ status: 'draft', approved_by: null, version: 1 });
    expect(await x.statusOf(applicationId)).toBe('selected');
    expect(await x.emails('offer_ready')).toHaveLength(0);
    expect(await x.auditRows('offer.approved')).toHaveLength(0);
    expect(await x.queued('OfferExpiryDue')).toHaveLength(0);
  });

  it('send_offer on a draft is refused even for the system actor (O1)', async () => {
    const { applicationId } = await drafted();
    const r = await withTx(t.db, (tx) =>
      x.pipeline.transitionInTx(tx, { applicationId, event: 'send_offer', actor: SYSTEM }),
    );
    expect(code(r)).toBe('forbidden');
    expect(await x.statusOf(applicationId)).toBe('selected');
  });
});

describe('withdraw', () => {
  it('lets the drafter withdraw their own draft without a transition or email', async () => {
    const { offer, applicationId } = await drafted();
    expect(code(await O().withdraw(HR, { offerId: offer.id, reason: '' }))).toBe('ok');
    expect((await x.offerRows())[0]).toMatchObject({ status: 'withdrawn', closed_by: HR.id });
    expect(await x.statusOf(applicationId)).toBe('selected');
    expect(await x.emails('offer_withdrawn')).toHaveLength(0);
    expect(await x.auditRows('offer.withdrawn')).toHaveLength(1);
  });

  it('lets hr_admin withdraw any draft but not another recruiter', async () => {
    const { offer } = await drafted();
    expect(code(await O().withdraw(HR2, { offerId: offer.id, reason: '' }))).toBe('forbidden');
    expect(code(await O().withdraw(ADMIN, { offerId: offer.id, reason: '' }))).toBe('ok');
  });

  it('withdraws an approved offer only as hr_admin, with a reason, then allows a new draft', async () => {
    const { offer, applicationId } = await approved();
    expect(code(await O().withdraw(HR, { offerId: offer.id, reason: SENTINEL }))).toBe('forbidden');
    expect(code(await O().withdraw(ADMIN, { offerId: offer.id, reason: '123456789' }))).toBe(
      'validation_failed',
    );
    expect(await x.statusOf(applicationId)).toBe('offered');
    expect(code(await O().withdraw(ADMIN2, { offerId: offer.id, reason: SENTINEL }))).toBe('ok');
    expect(await x.statusOf(applicationId)).toBe('selected');
    expect(await x.emails('offer_withdrawn')).toHaveLength(1);
    expect(await x.auditRows('offer.withdrawn')).toHaveLength(1);
    expect(code(await O().draft(HR, input(applicationId)))).toBe('ok');
  });

  it('keeps the reason only in offers.closed_reason', async () => {
    const { offer } = await approved();
    await O().withdraw(ADMIN2, { offerId: offer.id, reason: SENTINEL });
    expect((await x.offerRows())[0]!.closed_reason).toBe(SENTINEL);
    expect(await auditText(SENTINEL)).toHaveLength(0);
    expect(
      await x.rows(sql`SELECT 1 FROM notify.emails WHERE data::text LIKE ${`%${SENTINEL}%`}`),
    ).toHaveLength(0);
    expect(await x.rows(sql`SELECT 1 FROM pgboss.job WHERE data::text LIKE ${`%${SENTINEL}%`}`)).toHaveLength(
      0,
    );
    expect(await x.decisions()).toHaveLength(0);
  });

  it.each(['accepted', 'declined', 'expired'])('refuses a %s offer', async (status) => {
    const { offer } = await approved();
    await t.db.execute(
      sql`UPDATE onboarding.offers SET status = ${status}, accept_name = 'x', accepted_at = now() WHERE id = ${offer.id}`,
    );
    expect(code(await O().withdraw(ADMIN2, { offerId: offer.id, reason: SENTINEL }))).toBe('conflict');
  });
});

describe('list', () => {
  it('moves an application through the three lists', async () => {
    const applicationId = await x.seedApp('selected');
    const at = async (user = HR) => {
      const r = await O().list(user);
      if (!r.ok) throw r.error;
      return r.value;
    };
    expect((await at()).waitingForDraft.map((a) => a.applicationId)).toEqual([applicationId]);
    const d = await O().draft(HR, input(applicationId));
    const afterDraft = await at(HR2);
    expect(afterDraft.waitingForDraft).toHaveLength(0);
    expect(afterDraft.waitingForApproval).toHaveLength(1);
    expect(afterDraft.waitingForApproval[0]).toMatchObject({ fullName: 'Rahim Uddin', status: 'draft' });
    await O().approve(ADMIN, { offerId: d.ok ? d.value.id : '', expectedVersion: 1 });
    const afterApprove = await at();
    expect(afterApprove.waitingForApproval).toHaveLength(0);
    expect(afterApprove.approved).toHaveLength(1);
  });

  it('refuses a candidate and sys_admin', async () => {
    expect(code(await O().list(CAND))).toBe('forbidden');
    expect(code(await O().list(SYS))).toBe('forbidden');
  });
});
