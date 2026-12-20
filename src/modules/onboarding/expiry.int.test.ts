import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createJobsRuntime, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import type { Result } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { ADMIN, CAND, createWorld, HR, type World } from '../../../tests/helpers/onboarding';

let t: TestDb;
let rt: JobsRuntime;
let x: World;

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

const DAY = 86_400_000;
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const O = () => x.onboarding.offers;
const jobsOf = async (type: string) =>
  (await x.queued(type)).map((r) => r.data as DomainEvent<{ offerId: string }>);
const expireJob = async (offerId?: string) => {
  const all = await jobsOf('OfferExpiryDue');
  return all.find((e) => !offerId || e.payload.offerId === offerId)!;
};
const fire = (e: DomainEvent) => rt.deliver('onboarding.expiry', e);
const later = (days = 7) => (x.w.now = new Date(x.w.now.getTime() + days * DAY));

describe('offer expiry', () => {
  it('expires an approved offer at expires_at, declines the application and mails the candidate once', async () => {
    const { applicationId, offerId } = await x.approvedOffer();
    const job = await expireJob();
    later();
    await fire(job);
    expect((await x.offerRows())[0]).toMatchObject({ status: 'expired' });
    expect(await x.statusOf(applicationId)).toBe('offer_declined');
    expect(await x.emails('offer_expired')).toHaveLength(1);
    expect(await x.auditRows('offer.expired')).toHaveLength(1);
    expect((await x.auditRows('offer.expired'))[0]!.data).toEqual({ offerId, applicationId });
  });

  it('throws when it fires early and changes nothing, then works once the time has come', async () => {
    const { applicationId } = await x.approvedOffer();
    const job = await expireJob();
    later(6);
    await expect(fire(job)).rejects.toThrow();
    expect((await x.offerRows())[0]!.status).toBe('approved');
    expect(await x.statusOf(applicationId)).toBe('offered');
    later(1);
    await fire(job);
    expect((await x.offerRows())[0]!.status).toBe('expired');
  });

  it('does nothing twice, or after accept, decline or withdraw', async () => {
    const accepted = await x.approvedOffer();
    const job = await expireJob();
    await O().accept(CAND, { offerId: accepted.offerId, fullName: 'Rahim Uddin', ip: null });
    later();
    await fire(job);
    expect((await x.offerRows())[0]!.status).toBe('accepted');
    expect(await x.statusOf(accepted.applicationId)).toBe('hired');

    await x.reset();
    const declined = await x.approvedOffer();
    const j2 = await expireJob();
    await O().decline(CAND, { offerId: declined.offerId });
    later();
    await fire(j2);
    expect((await x.offerRows())[0]!.status).toBe('declined');

    await x.reset();
    const withdrawn = await x.approvedOffer();
    const j3 = await expireJob();
    await O().withdraw(ADMIN, { offerId: withdrawn.offerId, reason: 'Revising the offer terms' });
    later();
    await fire(j3);
    expect((await x.offerRows())[0]!.status).toBe('withdrawn');
    expect(await x.statusOf(withdrawn.applicationId)).toBe('selected');
    expect(await x.emails('offer_expired')).toHaveLength(0);

    await x.reset();
    await x.approvedOffer();
    const j4 = await expireJob();
    later();
    await fire(j4);
    await fire(j4);
    await rt.deliver('onboarding.expiry', { ...j4, id: '00000000-0000-4000-8000-00000000ffff' });
    expect(await x.emails('offer_expired')).toHaveLength(1);
    expect(await x.auditRows('offer.expired')).toHaveLength(1);
  });

  it('a stale job of a withdrawn offer cannot expire the redrafted one', async () => {
    const first = await x.approvedOffer();
    const stale = await expireJob(first.offerId);
    await O().withdraw(ADMIN, { offerId: first.offerId, reason: 'Revising the offer terms' });
    const d = await O().draft(HR, {
      applicationId: first.applicationId,
      salary: 31000,
      joiningDate: '2027-01-15',
      location: 'Dhaka',
      reportingManagerName: 'Karim Hasan',
      reportingManagerEmail: 'karim@example.test',
    });
    if (!d.ok) throw d.error;
    expect(code(await O().approve(ADMIN, { offerId: d.value.id, expectedVersion: d.value.version }))).toBe(
      'ok',
    );
    later(7);
    await fire(stale);
    const second = (await x.offerRows()).find((o) => o.id === d.value.id)!;
    expect(second.status).toBe('approved');
    expect(await x.statusOf(first.applicationId)).toBe('offered');
  });

  it('a stale job with the right offer id but an old expiry time changes nothing', async () => {
    const { offerId, applicationId } = await x.approvedOffer();
    const job = await expireJob();
    later(7);
    const stale = {
      ...job,
      payload: { ...job.payload, expiresAt: new Date(x.w.now.getTime() - 2 * DAY).toISOString() },
    };
    await fire(stale);
    expect((await x.offerRows()).find((o) => o.id === offerId)!.status).toBe('approved');
    expect(await x.statusOf(applicationId)).toBe('offered');
  });
});

describe('the application is withdrawn while offered', () => {
  it('closes the open offer as withdrawn and a later expiry job changes nothing', async () => {
    const { applicationId } = await x.approvedOffer();
    const job = await expireJob();
    const r = await x.pipeline.transition({
      applicationId,
      event: 'withdraw',
      actor: { type: 'candidate', id: CAND.id },
    });
    expect(r.ok).toBe(true);
    const moved = (await x.queued('ApplicationTransitioned'))
      .map((q) => q.data as DomainEvent<{ to: string }>)
      .find((e) => e.payload.to === 'withdrawn')!;
    await rt.deliver('onboarding.application_withdrawn', moved);
    const [o] = await x.offerRows();
    expect(o).toMatchObject({ status: 'withdrawn', closed_by: null, closed_reason: 'application_withdrawn' });
    expect(await x.auditRows('offer.withdrawn')).toHaveLength(1);
    later();
    await fire(job);
    expect((await x.offerRows())[0]!.status).toBe('withdrawn');
    expect(await x.statusOf(applicationId)).toBe('withdrawn');
    expect(await x.emails('offer_expired')).toHaveLength(0);
  });

  it('closes a draft offer too, and ignores other transitions', async () => {
    const applicationId = await x.seedApp('selected');
    await O().draft(HR, {
      applicationId,
      salary: 30000,
      joiningDate: '2027-01-15',
      location: 'Dhaka',
      reportingManagerName: 'Karim Hasan',
      reportingManagerEmail: 'karim@example.test',
    });
    await x.pipeline.transition({
      applicationId,
      event: 'withdraw',
      actor: { type: 'candidate', id: CAND.id },
    });
    const moved = (await x.queued('ApplicationTransitioned')).map(
      (q) => q.data as DomainEvent<{ to: string }>,
    )[0]!;
    await rt.deliver('onboarding.application_withdrawn', {
      ...moved,
      id: '00000000-0000-4000-8000-00000000eeee',
      payload: { ...moved.payload, to: 'viva_scheduled' },
    });
    expect((await x.offerRows())[0]!.status).toBe('draft');
    await rt.deliver('onboarding.application_withdrawn', moved);
    expect((await x.offerRows())[0]!.status).toBe('withdrawn');
  });
});
