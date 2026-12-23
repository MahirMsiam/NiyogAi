import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createJobsRuntime } from '@/shared/jobs';
import { fixedClock } from '@/shared/kernel';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createJobs, TEMPLATE_DEFAULTS, type Jobs } from './index';

let t: TestDb;
let jobs: Jobs;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const recruiter = { id: '00000000-0000-4000-8000-0000000000a2', role: 'hr_recruiter' as const };

const config = {
  eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 0 },
  screeningRubric: {
    criteria: [
      {
        id: 'k',
        labelBn: 'জ্ঞান',
        labelEn: 'Knowledge',
        weight: 100,
        descriptors: { 0: 'a', 2: 'b', 4: 'c' },
      },
    ],
  },
  ...TEMPLATE_DEFAULTS,
};

beforeAll(async () => {
  t = await startTestDb();
  const rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  await rt.start({ worker: false });
  jobs = createJobs({ db: t.db, clock, audit: createAuditWriter(clock), publisher: rt.publisher });
});
afterAll(async () => t?.stop());
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query('TRUNCATE jobs.job_config_versions, jobs.job_postings, jobs.positions CASCADE');
  await c.end();
});

async function draftJob(over: { closesAt?: Date; slug?: string } = {}) {
  const pos = await jobs.createPosition(admin, {
    titleBn: 'মেডিক্যাল ইনফরমেশন অফিসার',
    titleEn: 'Medical Information Officer',
    grade: '9',
    accessLevel: 2,
    salaryMin: 28000,
    salaryMax: 35000,
  });
  if (!pos.ok) throw pos.error;
  const job = await jobs.createJob(recruiter, {
    positionId: pos.value.id,
    slug: over.slug ?? 'mio-dhaka',
    titleBn: 'মেডিক্যাল ইনফরমেশন অফিসার',
    titleEn: 'Medical Information Officer',
    descriptionBn: 'বিবরণ',
    descriptionEn: 'Description',
    location: 'Dhaka',
    vacancies: 10,
    opensAt: new Date('2026-11-01T00:00:00Z'),
    closesAt: over.closesAt ?? new Date('2026-12-31T18:00:00Z'),
  });
  if (!job.ok) throw job.error;
  return job.value.id;
}

describe('jobs', () => {
  it('publish without config fails with validation_failed', async () => {
    const id = await draftJob();
    const r = await jobs.publishJob(admin, id);
    expect(r.ok || r.error.code).toBe('validation_failed');
  });

  it('recruiter cannot set config', async () => {
    const id = await draftJob();
    const r = await jobs.setJobConfig(recruiter, id, config);
    expect(r.ok || r.error.code).toBe('forbidden');
  });

  it('recruiter cannot publish', async () => {
    const id = await draftJob();
    await jobs.setJobConfig(admin, id, config);
    const r = await jobs.publishJob(recruiter, id);
    expect(r.ok || r.error.code).toBe('forbidden');
  });

  it('published open job is listed; past closes_at is not', async () => {
    const open = await draftJob();
    const closed = await draftJob({ slug: 'mio-closed', closesAt: new Date('2026-11-20T00:00:00Z') });
    for (const id of [open, closed]) {
      await jobs.setJobConfig(admin, id, config);
      await jobs.publishJob(admin, id);
    }
    const list = await jobs.listPublishedJobs(clock.now());
    expect(list.map((j) => j.slug)).toEqual(['mio-dhaka']);
    expect(await jobs.getPublishedJobBySlug('mio-closed', clock.now())).toBeNull();
  });

  it('a config change creates version 2 and keeps version 1 intact', async () => {
    const id = await draftJob();
    const v1 = await jobs.setJobConfig(admin, id, config);
    const v2 = await jobs.setJobConfig(admin, id, { ...config, assessmentWindowDays: 7 });
    if (!v1.ok || !v2.ok) throw new Error('config failed');
    expect(v2.value.versionNo).toBe(2);
    expect((await jobs.getConfigVersion(v1.value.id))!.assessmentWindowDays).toBe(5);
    expect((await jobs.getConfigVersion(v2.value.id))!.assessmentWindowDays).toBe(7);
    const forApply = await jobs.getJobForApplication('mio-dhaka', clock.now());
    expect(forApply).toBeNull(); // still draft
  });

  it('a stored version that predates a newer field gets its default', async () => {
    const id = await draftJob();
    const v = await jobs.setJobConfig(admin, id, config);
    if (!v.ok) throw new Error('config failed');
    const c = new Client({ connectionString: t.migratorUrl });
    await c.connect();
    await c.query(
      `UPDATE jobs.job_config_versions SET config = config - 'offerExpiryDays' - 'vivaBookingWindowDays' - 'checkInHighBelow' - 'checkInMediumBelow' - 'checkInLeaveAtMost' WHERE id = $1`,
      [v.value.id],
    );
    await c.end();
    const got = await jobs.getConfigVersion(v.value.id);
    expect(got!.offerExpiryDays).toBe(7);
    expect(got!.vivaBookingWindowDays).toBe(7);
    expect([got!.checkInHighBelow, got!.checkInMediumBelow, got!.checkInLeaveAtMost]).toEqual([2.5, 3.5, 2]);
  });

  it('publish appends an audit entry and getJobForApplication returns the current version', async () => {
    const id = await draftJob();
    const v = await jobs.setJobConfig(admin, id, config);
    await jobs.publishJob(admin, id);
    const rows = await t.db.execute(
      sql`SELECT action FROM trust.audit_log WHERE entity_id = ${id} ORDER BY seq`,
    );
    expect(rows.rows.map((r) => r.action)).toEqual(['job.created', 'job.config_set', 'job.published']);
    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
    const forApply = await jobs.getJobForApplication('mio-dhaka', clock.now());
    expect(forApply).toMatchObject({ jobPostingId: id, configVersionId: v.ok ? v.value.id : '' });
  });

  it('only a draft can be published and only a published job can be closed', async () => {
    const id = await draftJob();
    await jobs.setJobConfig(admin, id, config);
    const code = async (p: ReturnType<Jobs['publishJob']>) => {
      const r = await p;
      return r.ok ? 'ok' : r.error.code;
    };
    expect(await code(jobs.closeJob(admin, id))).toBe('conflict');
    expect(await code(jobs.publishJob(admin, id))).toBe('ok');
    expect(await code(jobs.publishJob(admin, id))).toBe('conflict');
    expect(await code(jobs.closeJob(admin, id))).toBe('ok');
    expect(await code(jobs.publishJob(admin, id))).toBe('conflict');
    // One entry each: the refused calls left none.
    for (const action of ['job.published', 'job.closed'])
      expect(await audited(t.db, action, id)).toMatchObject([{ actor: 'human', by: admin.id }]);
    const [job] = (await t.db.execute(sql`SELECT position_id FROM jobs.job_postings WHERE id = ${id}`)).rows;
    expect(await audited(t.db, 'position.created', job!.position_id as string)).toMatchObject([
      { actor: 'human', by: admin.id },
    ]);
  });

  it('createJob with an unknown position returns not_found', async () => {
    const r = await jobs.createJob(recruiter, {
      positionId: '00000000-0000-4000-8000-00000000dead',
      slug: 'orphan',
      titleBn: 'x',
      titleEn: 'x',
      descriptionBn: 'x',
      descriptionEn: 'x',
      location: 'Dhaka',
      vacancies: 1,
      opensAt: new Date('2026-11-01T00:00:00Z'),
      closesAt: new Date('2026-12-31T00:00:00Z'),
    });
    expect(r.ok || r.error.code).toBe('not_found');
  });

  it('position salary band must have min <= max', async () => {
    const r = await jobs.createPosition(admin, {
      titleBn: 'x',
      titleEn: 'x',
      grade: '1',
      accessLevel: 2,
      salaryMin: 5,
      salaryMax: 4,
    });
    expect(r.ok || r.error.code).toBe('validation_failed');
  });

  it('getPositionForJob returns the position terms, and null for an unknown or malformed id', async () => {
    const id = await draftJob();
    const r = await jobs.getPositionForJob(id);
    expect(r).toMatchObject({
      titleBn: 'মেডিক্যাল ইনফরমেশন অফিসার',
      titleEn: 'Medical Information Officer',
      accessLevel: 2,
      salaryMin: 28000,
      salaryMax: 35000,
    });
    expect(await jobs.getPositionForJob('00000000-0000-4000-8000-00000000ffff')).toBeNull();
    expect(await jobs.getPositionForJob('not-a-uuid')).toBeNull();
  });
});
