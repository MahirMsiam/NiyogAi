import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createScreeningReader, createScreeningSummaries, screenings } from '@/modules/evaluation';
import type { SessionUser } from '@/modules/identity';
import { createJobs, TEMPLATE_DEFAULTS } from '@/modules/jobs';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { fixedClock, SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { FORM, PDF } from '../../../tests/helpers/cv';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createPipeline, staffQueue, type Pipeline } from './index';

let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let queue: ReturnType<typeof staffQueue>;
let appId: string;
let jobId: string;
let idleJobId: string;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const staff = (role: string): SessionUser =>
  ({
    id: admin.id,
    sessionId: 's',
    email: 'hr@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
  }) as SessionUser;
const recruiter = staff('hr_recruiter');
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  notify.register(rt);
  await rt.start({ worker: false });
  const jobs = createJobs({ db: t.db, clock, audit, publisher: rt.publisher });
  pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    files: createFileStore(t.db),
  });
  queue = staffQueue({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    screening: createScreeningReader(t.db),
    summaries: createScreeningSummaries(t.db),
    assessment: async () => null,
    emailOf: async () => rahim.email,
    appUrl: 'http://localhost:3000',
  });
  const pos = await jobs.createPosition(admin, {
    titleBn: 'পদ',
    titleEn: 'Officer',
    grade: '9',
    accessLevel: 2,
    salaryMin: 1,
    salaryMax: 2,
  });
  if (!pos.ok) throw pos.error;
  // The second job never gets a screen_review item: it must not appear in the filter list.
  for (const [slug, titleEn] of [
    ['mio', 'Officer'],
    ['idle', 'Idle Officer'],
  ] as const) {
    const job = await jobs.createJob(admin, {
      positionId: pos.value.id,
      slug,
      titleBn: 'পদ',
      titleEn,
      descriptionBn: 'x',
      descriptionEn: 'x',
      location: 'Dhaka',
      vacancies: 1,
      opensAt: new Date('2026-11-01T00:00:00Z'),
      closesAt: new Date('2026-12-31T18:00:00Z'),
    });
    if (!job.ok) throw job.error;
    if (slug === 'mio') jobId = job.value.id;
    else idleJobId = job.value.id;
    await jobs.setJobConfig(admin, job.value.id, {
      eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 0 },
      screeningRubric: {
        criteria: [
          { id: 'k', labelBn: 'a', labelEn: 'Skills', weight: 100, descriptors: { 0: 'a', 2: 'b', 4: 'c' } },
        ],
      },
      ...TEMPLATE_DEFAULTS,
    });
    await jobs.publishJob(admin, job.value.id);
  }
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE pipeline.decisions, pipeline.applications, pipeline.candidates, storage.files,
     evaluation.screenings, platform.idempotency_keys, notify.emails CASCADE`,
  );
  await c.end();
  const r = await pipeline.apply({
    user: rahim,
    jobSlug: 'mio',
    form: FORM,
    cv: { bytes: PDF, fileName: 'cv.pdf' },
    now: clock.now(),
  });
  if (!r.ok) throw r.error;
  appId = r.value.applicationId;
  // An application on the idle job that stays out of screen_review: the status filter must exclude it.
  const idle = await pipeline.apply({
    user: rahim,
    jobSlug: 'idle',
    form: FORM,
    cv: { bytes: PDF, fileName: 'cv.pdf' },
    now: clock.now(),
  });
  if (!idle.ok) throw idle.error;
  await pipeline.transition({ applicationId: appId, event: 'start_screening', actor: SYSTEM });
  await pipeline.transition({ applicationId: appId, event: 'screen_to_review', actor: SYSTEM });
  await t.db.insert(screenings).values({
    applicationId: appId,
    redactedText: '[NAME] studied at [UNIVERSITY]. Built reports.',
    // Extra PII-looking keys must be dropped by the allow-lists, not passed through.
    eligibility: { eligible: true, failed: [], leakedPhone: 'LEAK-PHONE-1' },
    reasons: [{ id: 'k', rating: 3, evidence: ['Built reports'], reason: 'Good', leakedName: 'LEAK-NAME-1' }],
    fitScore: 67,
    aiBand: 'borderline',
    band: 'borderline',
    reviewReason: 'borderline',
  });
});

const decide = (user = recruiter, over: Record<string, unknown> = {}) =>
  queue.decideReview(user, {
    applicationId: appId,
    outcome: 'advance',
    reason: 'Clear evidence of skills',
    expectedVersion: 3,
    ...over,
  } as never);
const rows = async (q: string) => (await t.db.execute(sql.raw(q))).rows;

describe('INT-STAFF-QUEUE', () => {
  it('queue items contain no PII keys', async () => {
    const q = await queue.listReviewQueue(recruiter, {});
    const r = await queue.getBlindReview(recruiter, appId);
    expect(q.ok && q.value.data).toHaveLength(1);
    const json = JSON.stringify([q, r]);
    for (const pii of [
      FORM.fullName,
      'Rahim',
      'Uddin',
      rahim.email,
      FORM.phone,
      FORM.university,
      FORM.district,
    ])
      expect(json).not.toContain(pii);
    for (const leak of ['LEAK-PHONE-1', 'LEAK-NAME-1']) expect(json).not.toContain(leak);
    expect(q.ok && q.value.data[0]).toMatchObject({
      candidateCode: expect.stringMatching(/^C-[0-9A-F]{4}$/),
      reason: 'borderline',
    });
    expect(r.ok && r.value.criteria[0]).toMatchObject({ labelEn: 'Skills', labelBn: 'a', rating: 3 });
    expect(q.ok && q.value.data[0]).toMatchObject({ jobTitleEn: 'Officer', jobTitleBn: 'পদ' });
    // Exact key allow-list: nothing new can reach the blind DTO unnoticed.
    expect(Object.keys(q.ok ? q.value.data[0]! : {}).sort()).toEqual(
      [
        'aiBand',
        'applicationId',
        'candidateCode',
        'fitScore',
        'jobTitleBn',
        'jobTitleEn',
        'reason',
        'status',
        'submittedAt',
        'version',
      ].sort(),
    );
    expect(Object.keys(r.ok ? r.value.criteria[0]! : {}).sort()).toEqual(
      ['evidence', 'id', 'labelBn', 'labelEn', 'rating', 'reason'].sort(),
    );
  });

  it('lists the jobs that have review items, titles in both languages', async () => {
    const j = await queue.listReviewJobs(recruiter);
    expect(j.ok && j.value).toEqual([{ id: jobId, titleBn: 'পদ', titleEn: 'Officer' }]);
    expect(j.ok && j.value.map((x) => x.id)).not.toContain(idleJobId);
    const denied = await queue.listReviewJobs(staff('panel'));
    expect(denied.ok || denied.error.code).toBe('forbidden');
  });

  it('recruiter decision with a 5-character reason is rejected', async () => {
    const r = await decide(recruiter, { reason: 'short' });
    expect(r.ok || r.error.code).toBe('validation_failed');
    expect(await rows('SELECT 1 FROM pipeline.decisions')).toHaveLength(0);
  });

  it('panel role, candidates and staff without MFA are forbidden', async () => {
    for (const role of ['panel', 'candidate']) {
      const q = await queue.listReviewQueue(staff(role), {});
      expect(q.ok || q.error.code).toBe('forbidden');
      const b = await queue.getBlindReview(staff(role), appId);
      expect(b.ok || b.error.code).toBe('forbidden');
      const d = await decide(staff(role));
      expect(d.ok || d.error.code).toBe('forbidden');
    }
    const noMfa = await queue.listReviewQueue({ ...recruiter, mfaVerified: false }, {});
    expect(noMfa.ok || noMfa.error.details?.reason).toBe('mfa_required');
    const noMfaReview = await queue.getBlindReview({ ...recruiter, mfaVerified: false }, appId);
    expect(noMfaReview.ok || noMfaReview.error.details?.reason).toBe('mfa_required');
  });

  it('hr_admin can read the blind review', async () => {
    const r = await queue.getBlindReview(staff('hr_admin'), appId);
    expect(r.ok && r.value.applicationId).toBe(appId);
  });

  it('getBlindReview of an application not in screen_review is not_found', async () => {
    await decide();
    const r = await queue.getBlindReview(recruiter, appId);
    expect(r.ok || r.error.code).toBe('not_found');
  });

  it('a valid jobId narrows the queue to that job', async () => {
    const mine = await queue.listReviewQueue(recruiter, { jobId });
    expect(mine.ok && mine.value.data.map((d) => d.applicationId)).toEqual([appId]);
    const idle = await queue.listReviewQueue(recruiter, { jobId: idleJobId });
    expect(idle.ok && idle.value.data).toEqual([]);
  });

  it('a NaN limit is bounded, not an unbounded query', async () => {
    const q = await queue.listReviewQueue(recruiter, { limit: Number.NaN });
    expect(q.ok && q.value.data.length).toBe(1);
  });

  it('reversing the AI band is an override', async () => {
    await t.db.update(screenings).set({ aiBand: 'decline' });
    await decide();
    expect(await rows('SELECT is_override FROM pipeline.decisions')).toEqual([{ is_override: true }]);
  });

  it('decision that matches aiBand is not an override', async () => {
    await t.db.update(screenings).set({ aiBand: 'advance' });
    const r = await decide();
    expect(r.ok && r.value.status).toBe('assessment_invited');
    expect(await rows('SELECT is_override, ai_band, outcome FROM pipeline.decisions')).toEqual([
      { is_override: false, ai_band: 'advance', outcome: 'advance' },
    ]);
  });

  it('deciding a borderline band is not an override (DEC-06)', async () => {
    const r = await decide();
    expect(r.ok && r.value.status).toBe('assessment_invited');
    expect(await rows('SELECT is_override, ai_band, outcome, reason FROM pipeline.decisions')).toEqual([
      { is_override: false, ai_band: 'borderline', outcome: 'advance', reason: 'Clear evidence of skills' },
    ]);
    const email = await rows("SELECT template FROM notify.emails WHERE template = 'screening_advance'");
    expect(email).toHaveLength(1);
    const audit = await rows(
      `SELECT action FROM trust.audit_log WHERE entity_id = '${appId}' ORDER BY seq DESC LIMIT 1`,
    );
    expect(audit).toEqual([{ action: 'application.transitioned' }]);
    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
  });

  it('a stale expectedVersion is a conflict and changes nothing', async () => {
    const r = await decide(recruiter, { expectedVersion: 1 });
    expect(r.ok || r.error.code).toBe('conflict_version');
    expect(await rows('SELECT 1 FROM pipeline.decisions')).toHaveLength(0);
    expect(await rows("SELECT 1 FROM notify.emails WHERE template = 'screening_advance'")).toHaveLength(0);
  });
});
