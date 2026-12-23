import { Client } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createJobs, TEMPLATE_DEFAULTS } from '@/modules/jobs';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { FORM, PDF } from '../../../tests/helpers/cv';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createPipeline, reviewRequestService, type Pipeline } from './index';
import { applications } from './infrastructure/schema';

const DAY = 86_400_000;
const start = new Date('2026-11-27T10:00:00.000Z');
let at = start;
const clock = { now: () => at };
let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let svc: ReturnType<typeof reviewRequestService>;
let appId: string;
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const staff = {
  id: admin.id,
  sessionId: 's',
  email: 'hr@shapla.test',
  role: 'hr_recruiter',
  accessLevel: 3,
  locale: 'en',
  mfaEnrolled: true,
  mfaVerified: true,
} as SessionUser;
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};
const asUser = (u: { id: string; email: string }) =>
  ({ ...staff, id: u.id, email: u.email, role: 'candidate', accessLevel: 0 }) as SessionUser;
const me = asUser(rahim);
const other = asUser({ id: '00000000-0000-4000-8000-0000000000c2', email: 'o@candidate.test' });
const rows = async (q: string) => (await t.db.execute(sql.raw(q))).rows;
const status = async () => (await t.db.select().from(applications).where(eq(applications.id, appId)))[0]!;
const MSG = 'Please look again at my CV';

async function decline(stage: 'screening' | 'assessment', actor = SYSTEM) {
  const go = (event: Parameters<Pipeline['transition']>[0]['event'], a = SYSTEM, extra = {}) =>
    pipeline.transition({ applicationId: appId, event, actor: a, ...extra });
  await go('start_screening');
  if (stage === 'screening') {
    const r =
      actor.type === 'system'
        ? await go('screen_decline', SYSTEM, { decision: { stage, outcome: 'decline', aiBand: 'decline' } })
        : await go('screen_to_review').then(() =>
            go('review_decline', actor, {
              reason: 'Does not meet the minimum',
              decision: { stage, outcome: 'decline' },
            }),
          );
    if (!r.ok) throw r.error;
    return;
  }
  await go('screen_advance');
  await go('start_assessment', { type: 'candidate', id: rahim.id });
  await go('submit_assessment', SYSTEM);
  const r = await go('assessment_decline', SYSTEM, {
    decision: { stage, outcome: 'decline', aiBand: 'decline' },
  });
  if (!r.ok) throw r.error;
}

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
  svc = reviewRequestService({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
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
  const job = await jobs.createJob(admin, {
    positionId: pos.value.id,
    slug: 'mio',
    titleBn: 'পদ',
    titleEn: 'Officer',
    descriptionBn: 'x',
    descriptionEn: 'x',
    location: 'Dhaka',
    vacancies: 1,
    opensAt: new Date('2026-11-01T00:00:00Z'),
    closesAt: new Date('2026-12-31T18:00:00Z'),
  });
  if (!job.ok) throw job.error;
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
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  at = start;
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE pipeline.review_requests, pipeline.decisions, pipeline.applications, pipeline.candidates,
     storage.files, platform.idempotency_keys, notify.emails CASCADE`,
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
});

describe('INT-REVIEW-REQUESTS', () => {
  it('day 7 minus 1 ms is accepted, day 7 is refused', async () => {
    await decline('screening');
    at = new Date(start.getTime() + 7 * DAY - 1);
    expect((await svc.create(me, appId, MSG)).ok).toBe(true);
    await rows('DELETE FROM pipeline.review_requests');
    at = new Date(start.getTime() + 7 * DAY);
    const late = await svc.create(me, appId, MSG);
    expect(!late.ok && late.error.code).toBe('conflict');
  });

  it('a human decline is a conflict; another candidate gets not_found', async () => {
    await decline('screening', { type: 'human', id: admin.id });
    const r = await svc.create(me, appId, MSG);
    expect(!r.ok && r.error.code).toBe('conflict');
    const o = await svc.create(other, appId, MSG);
    expect(!o.ok && o.error.code).toBe('not_found');
  });

  it('a second request returns the existing one', async () => {
    await decline('screening');
    const a = await svc.create(me, appId, MSG);
    const b = await svc.create(me, appId, 'Another message');
    expect(a.ok && b.ok && a.value.id === b.value.id).toBe(true);
    expect(await rows('SELECT 1 FROM pipeline.review_requests')).toHaveLength(1);
    // One entry, and it does not hold the message.
    expect(await audited(t.db, 'review_request.created', appId)).toEqual([
      { actor: 'candidate', by: rahim.id, data: { requestId: a.ok && a.value.id, stage: 'screening' } },
    ]);
  });

  it('overturn of a screening decline opens a fresh assessment window and emails review_outcome', async () => {
    await decline('screening');
    const req = await svc.create(me, appId, MSG);
    if (!req.ok) throw req.error;
    at = new Date(start.getTime() + 3 * DAY);
    const d = await svc.decide(staff, req.value.id, {
      outcome: 'overturn',
      reason: 'The CV meets the rules',
    });
    expect(d.ok).toBe(true);
    const app = await status();
    expect(app.status).toBe('assessment_invited');
    expect(app.assessmentInvitedAt).toEqual(at);
    expect(await audited(t.db, 'review_request.decided', appId)).toEqual([
      { actor: 'human', by: staff.id, data: { requestId: req.value.id, outcome: 'overturned' } },
    ]);
    expect(await rows("SELECT 1 FROM notify.emails WHERE template = 'review_outcome'")).toHaveLength(1);
    expect((await verifyChain(t.db)).intact).toBe(true);
  });

  it('overturn of an assessment decline goes to viva_invited', async () => {
    await decline('assessment');
    const req = await svc.create(me, appId, MSG);
    if (!req.ok) throw req.error;
    await svc.decide(staff, req.value.id, { outcome: 'overturn', reason: 'Scoring missed an answer' });
    expect((await status()).status).toBe('viva_invited');
  });

  it('uphold keeps declined and still emails; short reason and a second decision are refused', async () => {
    await decline('screening');
    const req = await svc.create(me, appId, MSG);
    if (!req.ok) throw req.error;
    const short = await svc.decide(staff, req.value.id, { outcome: 'uphold', reason: 'too short' });
    expect(!short.ok && short.error.code).toBe('validation_failed');
    expect(
      (await svc.decide(staff, req.value.id, { outcome: 'uphold', reason: 'The rules were not met' })).ok,
    ).toBe(true);
    expect((await status()).status).toBe('declined');
    expect(await rows("SELECT 1 FROM notify.emails WHERE template = 'review_outcome'")).toHaveLength(1);
    const again = await svc.decide(staff, req.value.id, {
      outcome: 'overturn',
      reason: 'Changed my mind later',
    });
    expect(!again.ok && again.error.code).toBe('conflict');
  });

  it('a candidate cannot decide', async () => {
    await decline('screening');
    const req = await svc.create(me, appId, MSG);
    if (!req.ok) throw req.error;
    const r = await svc.decide({ ...staff, role: 'candidate' } as SessionUser, req.value.id, {
      outcome: 'overturn',
      reason: 'I deserve to pass this',
    });
    expect(r.ok).toBe(false);
  });
});
