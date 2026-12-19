import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAssessmentSummaries } from '@/modules/evaluation';
import type { SessionUser } from '@/modules/identity';
import { assessmentQueue, candidateCode, createPipeline, staffQueue } from '@/modules/pipeline';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { fixedClock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createViews, type Views } from './application/views';
import { bookings, vivaSlots } from './infrastructure/schema';

let t: TestDb;
let views: Views;
const clock = fixedClock('2026-12-20T12:00:00.000Z');
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const JOB = U(900);
const user = (id: string, role: string): SessionUser =>
  ({
    id,
    sessionId: 's',
    email: 'x@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
  }) as SessionUser;
const A = user(U(1), 'panel');
const OTHER = user(U(2), 'panel');
const HR = user(U(5), 'hr_recruiter');
const SYS = user(U(6), 'sys_admin');
const NAME = 'Rahim Uddin Secret';

let bookingId: string;
let applicationId: string;

async function seed(status: string) {
  const [c] = await t.db
    .insert(candidates)
    .values({
      userId: U(100),
      fullName: NAME,
      phone: '+8801700000000',
      district: 'Dhaka',
      university: 'DU',
      preferredLocale: 'en',
    })
    .returning({ id: candidates.id });
  const [a] = await t.db
    .insert(applications)
    .values({
      candidateId: c!.id,
      jobPostingId: JOB,
      jobConfigVersionId: JOB,
      status: status as 'viva_scheduled',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: clock.now(),
      submittedAt: clock.now(),
      statusChangedAt: clock.now(),
    })
    .returning({ id: applications.id });
  applicationId = a!.id;
  const [s] = await t.db
    .insert(vivaSlots)
    .values({
      jobPostingId: JOB,
      startsAt: new Date('2026-12-21T10:00:00Z'),
      endsAt: new Date('2026-12-21T11:00:00Z'),
      location: 'HQ',
      room: 'R1',
      panelUserIds: [A.id],
      chairUserId: A.id,
      createdBy: HR.id,
    })
    .returning({ id: vivaSlots.id });
  const [b] = await t.db
    .insert(bookings)
    .values({ slotId: s!.id, applicationId })
    .returning({ id: bookings.id });
  bookingId = b!.id;
}

beforeAll(async () => {
  t = await startTestDb();
  const pipeline = createPipeline({ db: t.db } as never);
  views = createViews({
    db: t.db,
    clock,
    pipeline,
    assessmentSummaries: createAssessmentSummaries(t.db),
    scoring: {
      read: async () => ({ ok: true, value: { own: null, others: null, submittedCount: 0, panelSize: 1 } }),
    },
  });
}, 120_000);
afterAll(async () => {
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.panel_scores, scheduling.bookings, scheduling.viva_slots, pipeline.applications, pipeline.candidates CASCADE',
  );
  await c.end();
});

describe('INT-VIVA-VIEWS', () => {
  it('shows the name to a panel member on the slot and to HR', async () => {
    await seed('viva_scheduled');
    for (const u of [A, HR]) {
      const r = await views.brief(u, bookingId);
      expect(r).toMatchObject({
        ok: true,
        value: {
          candidate: { fullName: NAME, district: 'Dhaka' },
          candidateCode: candidateCode(applicationId),
        },
      });
    }
  });

  it('hides the application from a panel member who is not on the slot', async () => {
    await seed('viva_scheduled');
    expect(await views.brief(OTHER, bookingId)).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await views.myVivas(OTHER)).toMatchObject({ ok: true, value: [] });
    expect(await views.brief(A, 'not-a-uuid')).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('a panel member of a replaced booking loses identity and the listing; HR keeps the history (M1)', async () => {
    await seed('viva_scheduled');
    const oldId = bookingId;
    await t.db.update(bookings).set({ status: 'cancelled', closedAt: clock.now() });
    const [s2] = await t.db
      .insert(vivaSlots)
      .values({
        jobPostingId: JOB,
        startsAt: new Date('2026-12-22T10:00:00Z'),
        endsAt: new Date('2026-12-22T11:00:00Z'),
        location: 'HQ',
        room: 'R2',
        panelUserIds: [OTHER.id],
        chairUserId: OTHER.id,
        createdBy: HR.id,
      })
      .returning({ id: vivaSlots.id });
    await t.db.insert(bookings).values({ slotId: s2!.id, applicationId });
    expect(await views.brief(A, oldId)).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await views.myVivas(A)).toMatchObject({ ok: true, value: [] });
    expect((await views.brief(HR, oldId)).ok).toBe(true);
  });

  it('shows no identity before viva_scheduled', async () => {
    await seed('viva_invited');
    expect(await views.brief(HR, bookingId)).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('refuses sys_admin', async () => {
    await seed('viva_scheduled');
    expect(await views.brief(SYS, bookingId)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await views.myVivas(SYS)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });

  it('lists vivas without identity', async () => {
    await seed('viva_scheduled');
    const r = await views.myVivas(A);
    expect(r.ok && r.value).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain(NAME);
  });

  it('keeps the staff queue and assessment queue free of identity (regression)', async () => {
    await seed('assessment_review');
    const jobs = { getJobTitles: async () => new Map([[JOB, { titleBn: 'b', titleEn: 'e' }]]) };
    const aq = assessmentQueue({
      db: t.db,
      jobs,
      assessment: {} as never,
      summaries: createAssessmentSummaries(t.db) as never,
    });
    const a = await aq.listReviewQueue(HR);
    expect(a.ok && a.value).toHaveLength(1);
    await t.db.update(applications).set({ status: 'screen_review' });
    const sq = staffQueue({ db: t.db, jobs, summaries: createAssessmentSummaries(t.db) } as never);
    const s = await sq.listReviewQueue(HR, {});
    expect(s.ok && s.value.data).toHaveLength(1);
    for (const out of [JSON.stringify(a), JSON.stringify(s)]) {
      for (const secret of [NAME, '+8801700000000', 'Dhaka', 'fullName', 'phone'])
        expect(out).not.toContain(secret);
    }
  });
});
