import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createJobs } from '@/modules/jobs';
import { createAuditWriter } from '@/shared/audit';
import { createDb, createPool } from '@/shared/db/client';
import { fixedClock, newId } from '@/shared/kernel';
import { runSeed } from '../../../seed/index';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createAnalytics, type Analytics, type FunnelRow } from './index';

const NOW = '2026-11-27T10:00:00.000Z';
let t: TestDb;
let analytics: Analytics;
let seeded: string[];

const staff = (role: string, mfaVerified = true): SessionUser =>
  ({
    id: '00000000-0000-4000-8000-0000000000a1',
    sessionId: 's',
    email: 'hr@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified,
  }) as SessionUser;
const recruiter = staff('hr_recruiter');

beforeAll(async () => {
  t = await startTestDb();
  const migrator = createPool(t.migratorUrl, 2);
  await runSeed({
    db: createDb(migrator),
    appEnv: 'test',
    candidates: 60,
    seed: 42,
    now: new Date(NOW),
    dataEncryptionKey: Buffer.alloc(32, 7).toString('base64'),
  });
  await migrator.end();
  const clock = fixedClock(NOW);
  const jobs = createJobs({
    db: t.db,
    clock,
    audit: createAuditWriter(clock),
    publisher: { publish: async () => {} },
  });
  analytics = createAnalytics({ db: t.db, jobs });
  seeded = (await t.pool.query('SELECT id FROM jobs.job_postings ORDER BY title_en, id')).rows.map(
    (r) => r.id,
  );
}, 120_000);
afterAll(async () => t?.stop());

const forJob = async (jobId: string) => {
  const r = await analytics.forJob(recruiter, jobId);
  if (!r.ok) throw r.error;
  return r.value;
};

// The reference: written over the base tables, never the views the service reads.
async function referenceFunnel(jobId: string): Promise<FunnelRow[]> {
  const { rows } = await t.pool.query(
    `SELECT a.status, EXISTS (SELECT 1 FROM pipeline.decisions d
         WHERE d.application_id = a.id AND d.stage = 'screening' AND d.outcome = 'advance') AS s,
       EXISTS (SELECT 1 FROM pipeline.decisions d
         WHERE d.application_id = a.id AND d.stage = 'assessment' AND d.outcome = 'advance') AS a,
       EXISTS (SELECT 1 FROM pipeline.decisions d
         WHERE d.application_id = a.id AND d.stage = 'viva' AND d.outcome = 'selected') AS v
     FROM pipeline.applications a WHERE a.job_posting_id = $1`,
    [jobId],
  );
  let reached: { status: string; s: boolean; a: boolean; v: boolean }[] = rows;
  return (['screening', 'assessment', 'viva', 'offer'] as const).map((stage) => {
    const on = reached.filter(
      (r) => r.status === 'hired' || { screening: r.s, assessment: r.a, viva: r.v, offer: false }[stage],
    );
    const here = reached.filter((r) => !on.includes(r)).map((r) => r.status);
    const notPassed = here.filter((s) => ['declined', 'not_selected'].includes(s)).length;
    const left = here.filter((s) => ['lapsed', 'withdrawn', 'offer_declined'].includes(s)).length;
    const row = {
      stage,
      reached: reached.length,
      passed: on.length,
      notPassed,
      left,
      inProgress: here.length - notPassed - left,
    };
    reached = on;
    return row;
  });
}

/** The median computed here, from each application's first instant. */
function referenceDays(rows: { submitted_at: Date; at: Date }[]) {
  const d = rows.map((r) => (r.at.getTime() - r.submitted_at.getTime()) / 86_400_000).sort((x, y) => x - y);
  const n = d.length;
  return { n, medianDays: n ? (d[(n - 1) >> 1]! + d[n >> 1]!) / 2 : null };
}
const firstAdvances = async (jobId: string) =>
  (
    await t.pool.query(
      `SELECT a.submitted_at, min(d.decided_at) AS at FROM pipeline.applications a
       JOIN pipeline.decisions d ON d.application_id = a.id AND d.stage = 'assessment' AND d.outcome = 'advance'
       WHERE a.job_posting_id = $1 GROUP BY a.id`,
      [jobId],
    )
  ).rows;
const firstApprovals = async (jobId: string) =>
  (
    await t.pool.query(
      `SELECT a.submitted_at, min(o.approved_at) AS at FROM pipeline.applications a
       JOIN onboarding.offers o ON o.application_id = a.id AND o.approved_at IS NOT NULL
       WHERE a.job_posting_id = $1 GROUP BY a.id`,
      [jobId],
    )
  ).rows;

const near = (d: { medianDays: number | null; n: number }) => ({
  n: d.n,
  medianDays: d.medianDays === null ? null : expect.closeTo(d.medianDays, 6),
});

describe('INT-ANL-01 on seed data', () => {
  it('each number equals the reference query over the base tables', async () => {
    expect(seeded).toHaveLength(3);
    const all: FunnelRow[] = [];
    let offers = 0;
    let shortlisted = 0;
    for (const id of seeded) {
      const got = await forJob(id);
      expect(got.funnel).toEqual(await referenceFunnel(id));
      expect(got.toShortlist).toEqual(near(await referenceDays(await firstAdvances(id))));
      expect(got.toOffer).toEqual(near(await referenceDays(await firstApprovals(id))));
      all.push(...got.funnel);
      offers += got.toOffer.n;
      shortlisted += got.toShortlist.n;
    }
    // Not vacuous: the seed has each kind of outcome.
    const sum = (k: 'passed' | 'notPassed' | 'left', stage: string) =>
      all.filter((r) => r.stage === stage).reduce((s, r) => s + r[k], 0);
    expect(sum('passed', 'offer')).toBeGreaterThan(0);
    expect(sum('notPassed', 'screening')).toBeGreaterThan(0);
    expect(sum('left', 'viva')).toBeGreaterThan(0);
    expect(offers).toBeGreaterThan(0);
    expect(shortlisted).toBeGreaterThan(0);
  });

  it('lists the jobs that have applications, with titles, in title order', async () => {
    const r = await analytics.jobsWithApplications(recruiter);
    if (!r.ok) throw r.error;
    expect(r.value.map((j) => j.id)).toEqual(seeded);
    expect(r.value[0]).toEqual({ id: seeded[0], titleBn: expect.any(String), titleEn: expect.any(String) });
  });
});

const day = (n: number) => new Date(Date.parse(NOW) + n * 86_400_000);

/** A posting of its own, so the edge cases do not touch the seeded numbers. */
async function newJob(): Promise<string> {
  const id = newId();
  const c = createPool(t.migratorUrl, 1);
  await c.query(
    `INSERT INTO jobs.job_postings
     SELECT (jsonb_populate_record(p, jsonb_build_object('id', $1::uuid, 'slug', $1::text))).*
     FROM jobs.job_postings p LIMIT 1`,
    [id],
  );
  await c.end();
  return id;
}

async function apply(jobId: string, status: string): Promise<string> {
  const id = newId();
  // No candidate: retention has deleted them, and the application still counts.
  await t.pool.query(
    `INSERT INTO pipeline.applications (id, candidate_id, job_posting_id, job_config_version_id, status,
       education_level, subject, passing_year, experience_years, consent_version, consented_at, submitted_at, status_changed_at)
     VALUES ($1, NULL, $2, $2, $3, 'bachelor', 'x', 2020, 1, 'consent.v1', $4, $4, $4)`,
    [id, jobId, status, day(0)],
  );
  return id;
}

const decide = (applicationId: string, stage: string, outcome: string, at: number, actor = 'human') =>
  t.pool.query(
    `INSERT INTO pipeline.decisions (application_id, stage, outcome, actor_type, is_override, decided_at)
     VALUES ($1, $2, $3, $4, false, $5)`,
    [applicationId, stage, outcome, actor, day(at)],
  );

const offer = (applicationId: string, status: string, approvedAt: number) =>
  t.pool.query(
    `INSERT INTO onboarding.offers (application_id, status, salary, joining_date, location,
       reporting_manager_name, reporting_manager_email, drafted_by, approved_by, approved_at, expires_at, letter_sha256)
     VALUES ($1, $2, 1, '2027-01-01', 'x', 'x', 'm@shapla.test', $3, $4, $5, $5, 'x')`,
    [applicationId, status, newId(), newId(), day(approvedAt)],
  );

describe('analytics edge cases', () => {
  it('counts an overturned decline as passed, a purged candidate, and the first approval', async () => {
    const job = await newJob();
    const overturned = await apply(job, 'assessment_invited');
    await decide(overturned, 'screening', 'decline', 1, 'system');
    await decide(overturned, 'screening', 'advance', 2);
    const offered = await apply(job, 'offered');
    await decide(offered, 'screening', 'advance', 1);
    await decide(offered, 'assessment', 'advance', 2);
    await decide(offered, 'viva', 'selected', 3);
    await offer(offered, 'withdrawn', 4);
    await offer(offered, 'approved', 9);

    const got = await forJob(job);
    expect(got.funnel.map((r) => [r.reached, r.passed, r.inProgress])).toEqual([
      [2, 2, 0],
      [2, 1, 1],
      [1, 1, 0],
      [1, 0, 1],
    ]);
    expect(got.toShortlist).toEqual({ medianDays: 2, n: 1 });
    expect(got.toOffer).toEqual({ medianDays: 4, n: 1 });
  });

  it('a job with no applications has zeros and no median', async () => {
    const got = await forJob(await newJob());
    expect(got.funnel.every((r) => r.reached === 0)).toBe(true);
    expect(got.toShortlist).toEqual({ medianDays: null, n: 0 });
    expect(got.toOffer).toEqual({ medianDays: null, n: 0 });
  });

  it('a malformed or unknown job id is not found', async () => {
    for (const id of ['nope', `${seeded[0]}'; --`, newId()]) {
      const r = await analytics.forJob(recruiter, id);
      expect(!r.ok && r.error.code, id).toBe('not_found');
    }
  });

  it('refuses all but HR with a second factor, before any query', async () => {
    const touched = () => {
      throw new Error('queried before the role check');
    };
    const locked = createAnalytics({
      db: new Proxy({}, { get: touched }) as never,
      jobs: { getJobTitles: touched },
    });
    const users = ['panel', 'sys_admin', 'employee', 'candidate'].map((r) => staff(r));
    for (const user of [...users, staff('hr_admin', false), staff('hr_recruiter', false)]) {
      for (const r of [await locked.jobsWithApplications(user), await locked.forJob(user, seeded[0]!)])
        expect(!r.ok && r.error.code, user.role).toBe('forbidden');
    }
    const admin = await analytics.forJob(staff('hr_admin'), seeded[0]!);
    expect(admin.ok).toBe(true);
  });
});
