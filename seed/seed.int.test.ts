import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { user } from '@/modules/identity/infrastructure/schema';
import { jobPostings } from '@/modules/jobs/infrastructure/schema';
import { candidates, applications } from '@/modules/pipeline/infrastructure/schema';
import { screenings } from '@/modules/evaluation';
import { verifyChain } from '@/shared/audit';
import { createDb, createPool } from '@/shared/db/client';
import { startTestDb, type TestDb } from '../tests/helpers/db';
import { createAssistantCore } from '@/modules/assistant';
import { createAuditWriter } from '@/shared/audit';
import { fixedClock } from '@/shared/kernel';
import { runSeed } from './index';
import { KNOWLEDGE_MARKERS } from './knowledge-markers';

let t: TestDb;
let migrator: ReturnType<typeof createPool>;
const key = Buffer.alloc(32, 7).toString('base64');
const opts = () => ({
  db: createDb(migrator),
  appEnv: 'test',
  candidates: 24,
  seed: 42,
  now: new Date('2026-11-27T10:00:00.000Z'),
  dataEncryptionKey: key,
});

async function snapshot() {
  return t.db
    .select({
      email: user.email,
      name: candidates.fullName,
      score: screenings.fitScore,
      band: screenings.band,
    })
    .from(applications)
    .innerJoin(candidates, eq(candidates.id, applications.candidateId))
    .innerJoin(user, eq(user.id, candidates.userId))
    .leftJoin(screenings, eq(screenings.applicationId, applications.id))
    .orderBy(asc(user.email), asc(applications.jobPostingId));
}

beforeAll(async () => {
  t = await startTestDb();
  migrator = createPool(t.migratorUrl, 2);
});
afterAll(async () => {
  await migrator?.end();
  await t?.stop();
});

describe('seed', () => {
  it('seeding twice with seed 42 gives identical candidate names and scores', async () => {
    await runSeed(opts());
    const first = await snapshot();
    const { secrets } = await runSeed(opts());
    const second = await snapshot();
    expect(first).toHaveLength(24);
    const key = (r: (typeof first)[number]) => [r.email, r.name, r.score, r.band];
    expect(second.map(key)).toEqual(first.map(key));
    expect(Object.keys(secrets).sort()).toEqual([
      'hr.admin@shapla.test',
      'hr.recruiter@shapla.test',
      'panel1@shapla.test',
      'panel2@shapla.test',
      'sysadmin@shapla.test',
    ]);
    expect(await t.db.select().from(jobPostings)).toHaveLength(3);
  });

  it('audit chain is intact after seeding', async () => {
    const status = await verifyChain(t.db);
    expect(status.intact).toBe(true);
    if (status.intact) expect(status.count).toBeGreaterThan(24);
  });

  it('no seeded email uses a real domain (all end in .test)', async () => {
    const emails = (await t.db.select({ e: user.email }).from(user)).map((r) => r.e);
    expect(emails.length).toBeGreaterThan(24);
    expect(emails.filter((e) => !e.endsWith('.test'))).toEqual([]);
  });

  it('seeds 20 published knowledge documents over levels 0-5 that are retrievable at their level and above only', async () => {
    const clock = fixedClock('2026-11-27T10:00:00.000Z');
    const { retriever } = createAssistantCore({
      db: t.db,
      clock,
      audit: createAuditWriter(clock),
      minScore: 0.3,
    });
    expect(KNOWLEDGE_MARKERS).toHaveLength(20);
    expect(new Set(KNOWLEDGE_MARKERS.map((m) => m.marker)).size).toBe(20);
    expect(new Set(KNOWLEDGE_MARKERS.map((m) => m.level))).toEqual(new Set([0, 1, 2, 3, 4, 5]));
    expect(new Set(KNOWLEDGE_MARKERS.map((m) => m.lang))).toEqual(new Set(['bn', 'en']));
    for (const m of KNOWLEDGE_MARKERS)
      for (const level of [0, 1, 2, 3, 4, 5] as const) {
        const hit = (await retriever.retrieve(level, m.marker)).some((c) => c.content.includes(m.marker));
        expect(hit, `${m.marker} at level ${level}`).toBe(level >= m.level);
      }
  });

  it('refuses when APP_ENV=staging', async () => {
    await expect(runSeed({ ...opts(), appEnv: 'staging' })).rejects.toThrow(/refus/i);
  });
});

describe('seed consistency (ANL-01, ANL-02)', () => {
  const now = new Date('2026-11-27T10:00:00.000Z');
  const run = () => runSeed({ ...opts(), candidates: 60 });
  const count = async (q: ReturnType<typeof sql>) => Number((await t.db.execute(q)).rows[0]!.n);

  beforeAll(async () => {
    await run();
  }, 120_000);

  it('runs again when samples, review requests and pauses exist', async () => {
    await t.db.execute(sql`
      INSERT INTO pipeline.audit_samples (decision_id, job_posting_id, stage, sample_day)
      SELECT d.id, a.job_posting_id, d.stage, '2026-11-26' FROM pipeline.decisions d
      JOIN pipeline.applications a ON a.id = d.application_id LIMIT 1
      ON CONFLICT DO NOTHING`);
    await t.db.execute(sql`
      INSERT INTO pipeline.review_requests (application_id, stage, message, requested_at)
      SELECT id, 'screening', 'please look again', now() FROM pipeline.applications LIMIT 1
      ON CONFLICT DO NOTHING`);
    await t.db.execute(sql`
      INSERT INTO trust.decline_pauses (job_posting_id, stage, reason, metric)
      SELECT id, 'screening', 'adverse_impact', '{}' FROM jobs.job_postings LIMIT 1`);
    await run();
    expect(await count(sql`SELECT count(*) AS n FROM trust.decline_pauses`)).toBe(0);
  }, 180_000);

  it('gives the same candidates the same statuses and decisions on every run', async () => {
    const outcomes = async () =>
      (
        await t.db.execute(sql`
          SELECT u.email, a.status, d.stage, d.outcome, d.decided_at
          FROM pipeline.applications a
          JOIN pipeline.candidates c ON c.id = a.candidate_id
          JOIN identity."user" u ON u.id = c.user_id
          LEFT JOIN pipeline.decisions d ON d.application_id = a.id
          ORDER BY u.email, d.decided_at, d.stage, d.outcome`)
      ).rows;
    const before = await outcomes();
    await run();
    expect(await outcomes()).toEqual(before);
  }, 180_000);

  it('gives every status the decisions that lead to it, and no others', async () => {
    // A no-show lapse is past viva_invited; a missed assessment is not.
    const bad = await t.db.execute(sql`
      WITH f AS (
        SELECT a.status, a.submitted_at,
          a.status IN ('viva_invited','viva_scheduled','viva_completed','selected','not_selected','offered','hired','offer_declined')
            OR (a.status = 'lapsed' AND EXISTS (SELECT 1 FROM scheduling.bookings b WHERE b.application_id = a.id)) AS past_assessment,
          a.status IN ('selected','offered','hired','offer_declined') AS past_viva,
          min(d.decided_at) FILTER (WHERE d.stage = 'screening') AS screened,
          min(d.decided_at) FILTER (WHERE d.stage = 'assessment' AND d.outcome = 'advance') AS assessed,
          min(d.decided_at) FILTER (WHERE d.stage = 'viva' AND d.outcome = 'selected') AS selected,
          min(d.decided_at) FILTER (WHERE d.stage = 'viva') AS viva,
          (SELECT min(o.approved_at) FROM onboarding.offers o WHERE o.application_id = a.id) AS offered
        FROM pipeline.applications a LEFT JOIN pipeline.decisions d ON d.application_id = a.id
        GROUP BY a.id)
      SELECT * FROM f WHERE past_assessment <> (assessed IS NOT NULL)
        OR past_viva <> (selected IS NOT NULL)
        OR screened < submitted_at OR assessed <= screened OR viva < assessed OR offered < selected
        OR greatest(screened, assessed, viva) > ${now.toISOString()}::timestamptz`);
    expect(bad.rows).toEqual([]);
    expect(await count(sql`SELECT count(*) AS n FROM pipeline.applications WHERE status = 'hired'`)).toBe(1);
  });

  it('has reviewed samples, an override and a review request in each state', async () => {
    const sampled = await t.db.execute(sql`SELECT DISTINCT agree FROM pipeline.audit_samples ORDER BY agree`);
    expect(sampled.rows.map((r) => r.agree)).toEqual([false, true, null]);
    expect(await count(sql`SELECT count(*) AS n FROM pipeline.decisions WHERE is_override`)).toBeGreaterThan(
      0,
    );
    const reqs = await t.db.execute(sql`SELECT status FROM pipeline.review_requests ORDER BY status`);
    expect(reqs.rows.map((r) => r.status)).toEqual(['open', 'overturned', 'upheld']);
    expect((await verifyChain(t.db)).intact).toBe(true);
  });

  // Last, because the checks above read every application.
  it('leaves people on other jobs alone, however often it runs', async () => {
    const uid = '00000000-0000-4000-8000-00000000a001';
    // Sorts before every seeded address, so a query without a job filter picks this person first.
    await t.db.execute(
      sql`INSERT INTO identity."user" (id, email, name, role) VALUES (${uid}, 'a@candidate.test', 'Out Sider', 'candidate')`,
    );
    await t.db.execute(sql`
      INSERT INTO pipeline.candidates (id, user_id, full_name, phone, district, gender, university, preferred_locale)
      VALUES (${uid}, ${uid}, 'Out Sider', '01700000000', 'Dhaka', 'female', 'BUET', 'en')`);
    // Each on a job of its own: the application id doubles as the job id.
    for (const [n, status] of ['assessment_invited', 'viva_invited', 'declined'].entries()) {
      const id = `00000000-0000-4000-8000-00000000b00${n}`;
      await t.db.execute(sql`
        INSERT INTO pipeline.applications (id, candidate_id, job_posting_id, job_config_version_id, status,
          education_level, subject, passing_year, experience_years, consent_version, consented_at, submitted_at, status_changed_at)
        VALUES (${id}, ${uid}, ${id}, ${id}, ${status}, 'bachelor', 'x', 2020, 1, 'consent.v2', ${now.toISOString()}, ${now.toISOString()}, ${now.toISOString()})`);
      await t.db.execute(sql`
        INSERT INTO pipeline.decisions (application_id, stage, outcome, actor_type, ai_band, is_override, decided_at)
        VALUES (${id}, 'screening', ${status === 'declined' ? 'decline' : 'advance'}, 'system',
          ${status === 'declined' ? 'decline' : 'advance'}, false, ${now.toISOString()}::timestamptz - interval '1 day')`);
    }
    await t.db.execute(sql`
      INSERT INTO trust.decline_pauses (job_posting_id, stage, reason, metric)
      VALUES ('00000000-0000-4000-8000-00000000b000', 'screening', 'adverse_impact', '{}')`);
    const outsider = async () =>
      (
        await t.db.execute(sql`
          SELECT a.id, a.status, u.role,
            (SELECT count(*) FROM pipeline.decisions d WHERE d.application_id = a.id) AS decisions,
            (SELECT count(*) FROM pipeline.audit_samples s WHERE s.job_posting_id = a.job_posting_id) AS samples,
            (SELECT count(*) FROM pipeline.review_requests r WHERE r.application_id = a.id) AS requests,
            (SELECT count(*) FROM onboarding.offers o WHERE o.application_id = a.id) AS offers,
            (SELECT count(*) FROM trust.decline_pauses p WHERE p.job_posting_id = a.job_posting_id) AS pauses
          FROM pipeline.applications a JOIN identity."user" u ON u.id = ${uid}
          WHERE a.candidate_id = ${uid} ORDER BY a.id`)
      ).rows;
    const before = await outsider();
    expect(before).toHaveLength(3);
    for (let i = 0; i < 2; i++) {
      await run();
      expect(await outsider()).toEqual(before);
    }
  }, 240_000);
});
