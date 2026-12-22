import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createJobs, TEMPLATE_DEFAULTS, type Jobs } from '@/modules/jobs';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createIdempotency } from '@/shared/http/idempotency';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { fixedClock, SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { DOCX, FORM, PDF } from '../../../tests/helpers/cv';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createPipeline, type Pipeline } from './index';

let t: TestDb;
let rt: JobsRuntime;
let jobs: Jobs;
let jobId: string;
let pipeline: Pipeline;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const hr = { type: 'human' as const, id: admin.id };
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};
const karim = { ...rahim, id: '00000000-0000-4000-8000-0000000000c2', email: 'karim@candidate.test' };
const CLOSES = '2026-12-31T18:00:00.000Z'; // 00:00 on 1 January in Dhaka

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  notify.register(rt);
  // publish() only enqueues for registered handlers, so stand in for the Level 1 screener.
  rt.registerHandler('test.submitted', 'ApplicationSubmitted', async () => {});
  await rt.start({ worker: false });
  jobs = createJobs({ db: t.db, clock, audit, publisher: rt.publisher });
  pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    files: createFileStore(t.db),
  });
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE jobs.job_config_versions, jobs.job_postings, jobs.positions, pipeline.decisions,
     pipeline.applications, pipeline.candidates, storage.files, platform.idempotency_keys, notify.emails CASCADE`,
  );
  await c.query('DELETE FROM pgboss.job');
  await c.end();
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
    closesAt: new Date(CLOSES),
  });
  if (!job.ok) throw job.error;
  jobId = job.value.id;
  await jobs.setJobConfig(admin, jobId, {
    eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 0 },
    screeningRubric: {
      criteria: [
        { id: 'k', labelBn: 'a', labelEn: 'a', weight: 100, descriptors: { 0: 'a', 2: 'b', 4: 'c' } },
      ],
    },
    ...TEMPLATE_DEFAULTS,
  });
  await jobs.publishJob(admin, job.value.id);
});

const apply = (user = rahim, now = clock.now()) =>
  pipeline.apply({ user, jobSlug: 'mio', form: FORM, cv: { bytes: PDF, fileName: 'cv.pdf' }, now });
const applied = async (user = rahim) => {
  const r = await apply(user);
  if (!r.ok) throw r.error;
  return r.value.applicationId;
};
const count = async (table: string) => {
  const [schema, name] = table.split('.') as [string, string];
  const q = sql`SELECT count(*) AS n FROM ${sql.identifier(schema)}.${sql.identifier(name)}`;
  return Number((await t.db.execute(q)).rows[0]!.n);
};
const boss = async (name: string) =>
  Number((await t.db.execute(sql`SELECT count(*) AS n FROM pgboss.job WHERE name = ${name}`)).rows[0]!.n);

describe('INT-APP', () => {
  it('creates application, candidate, file, audit entry, event and one email', async () => {
    const id = await applied();
    for (const table of ['pipeline.applications', 'pipeline.candidates', 'storage.files', 'notify.emails'])
      expect(await count(table)).toBe(1);
    expect(await boss('test.submitted')).toBe(1);
    const audit = await t.db.execute(sql`SELECT action FROM trust.audit_log WHERE entity_id = ${id}`);
    expect(audit.rows.map((r) => r.action)).toEqual(['application.submitted']);
    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
  });

  it('stores the consent version and time (APP-03)', async () => {
    await applied();
    const rows = await t.db.execute(
      sql`SELECT consent_version, consented_at = ${clock.now().toISOString()}::timestamptz AS on_time
          FROM pipeline.applications`,
    );
    expect(rows.rows).toEqual([{ consent_version: 'consent.v2', on_time: true }]);
  });

  it('a form opened before consent.v2 is accepted and stored as consent.v1', async () => {
    const r = await pipeline.apply({
      user: rahim,
      jobSlug: 'mio',
      form: { ...FORM, consentVersion: 'consent.v1' },
      cv: { bytes: PDF, fileName: 'cv.pdf' },
      now: clock.now(),
    });
    expect(r.ok).toBe(true);
    const rows = await t.db.execute(sql`SELECT consent_version FROM pipeline.applications`);
    expect(rows.rows).toEqual([{ consent_version: 'consent.v1' }]);
  });

  it('a second apply returns the existing application and writes nothing new', async () => {
    const id = await applied();
    const again = await apply();
    expect(again.ok && again.value).toEqual({ applicationId: id, created: false });
    for (const table of ['pipeline.applications', 'storage.files', 'notify.emails'])
      expect(await count(table)).toBe(1);
    expect(await boss('test.submitted')).toBe(1);
  });

  it('two simultaneous applies make exactly one application', async () => {
    const results = await Promise.all([apply(), apply()]);
    expect(results.map((r) => r.ok && r.value.created).sort()).toEqual([false, true]);
    expect(await count('storage.files')).toBe(1);
  });

  it('accepts 23:59:59 Dhaka on the closing day and rejects closes_at exactly', async () => {
    expect((await apply(rahim, new Date('2026-12-31T17:59:59Z'))).ok).toBe(true);
    const late = await apply(karim, new Date(CLOSES));
    expect(late.ok || late.error.details?.reason).toBe('closed');
  });

  it('audit data holds no name, email or phone', async () => {
    await applied();
    const rows = await t.db.execute(sql`SELECT data::text AS d FROM trust.audit_log`);
    const all = rows.rows.map((r) => r.d).join(' ');
    for (const pii of [FORM.fullName, rahim.email, FORM.phone]) expect(all).not.toContain(pii);
  });

  it('the same idempotency key returns the stored response, per user', async () => {
    const once = createIdempotency(t.db, clock);
    let runs = 0;
    const run = async () => Response.json({ run: ++runs }, { status: 201 });
    const first = await once('k1', rahim.id, run);
    const second = await once('k1', rahim.id, run);
    expect([second.status, await second.json()]).toEqual([201, await first.json()]);
    expect((await (await once('k1', karim.id, run)).json()).run).toBe(2);
    expect((await once(null, rahim.id, run)).status).toBe(400);
  });

  it('does not store a failed response, so a retry runs again', async () => {
    const once = createIdempotency(t.db, clock);
    await once('k2', rahim.id, async () => new Response('no', { status: 400 }));
    expect((await once('k2', rahim.id, async () => new Response('yes', { status: 201 }))).status).toBe(201);
  });
});

describe('transitions', () => {
  it('INT-PIPE-CONC-01: of two transitions on one version, one gets conflict_version', async () => {
    const id = await applied();
    const go = () =>
      pipeline.transition({ applicationId: id, event: 'start_screening', actor: SYSTEM, expectedVersion: 1 });
    const results = await Promise.all([go(), go()]);
    expect(results.map((r) => (r.ok ? r.value.status : r.error.code)).sort()).toEqual([
      'conflict_version',
      'screening',
    ]);
  });

  it('a human decision needs a real reason and records an override', async () => {
    const id = await applied();
    for (const event of ['start_screening', 'screen_to_review'] as const)
      await pipeline.transition({ applicationId: id, event, actor: SYSTEM });
    const decide = (reason: string) =>
      pipeline.transition({
        applicationId: id,
        event: 'review_decline',
        actor: hr,
        reason,
        decision: { stage: 'screening', outcome: 'decline', aiBand: 'advance' },
      });
    const blank = await decide('          ');
    expect(blank.ok || blank.error.code).toBe('validation_failed');
    expect((await decide('Missing required subject')).ok).toBe(true);
    const rows = await t.db.execute(sql`SELECT outcome, is_override, actor_type FROM pipeline.decisions`);
    expect(rows.rows).toEqual([{ outcome: 'decline', is_override: true, actor_type: 'human' }]);
  });
});

describe('applicationsWithStatus and openApplicationIds', () => {
  const setStatus = (id: string, status: string, at: string) =>
    t.db.execute(
      sql`UPDATE pipeline.applications SET status = ${status}, status_changed_at = ${at}::timestamptz WHERE id = ${id}`,
    );

  it('lists only that status, oldest first, and an empty array when none', async () => {
    const a = await applied();
    const b = await applied(karim);
    await setStatus(a, 'selected', '2026-11-27T12:00:00Z');
    await setStatus(b, 'selected', '2026-11-27T11:00:00Z');
    expect((await pipeline.applicationsWithStatus('selected')).map((r) => r.applicationId)).toEqual([b, a]);
    expect(await pipeline.applicationsWithStatus('offered')).toEqual([]);
  });

  it("openApplicationIds returns the user's non-terminal applications except the given one", async () => {
    const a = await applied();
    await applied(karim);
    expect(await pipeline.openApplicationIds(rahim.id, a)).toEqual([]);
    expect(await pipeline.openApplicationIds(rahim.id, '00000000-0000-4000-8000-00000000ffff')).toEqual([a]);
    await setStatus(a, 'withdrawn', '2026-11-27T12:00:00Z');
    expect(await pipeline.openApplicationIds(rahim.id, '00000000-0000-4000-8000-00000000ffff')).toEqual([]);
  });
});

describe('IAM-03: personal data can be deleted', () => {
  it('deleting candidates keeps their applications and decisions, unlinked', async () => {
    const id = await applied();
    await applied(karim);
    for (const event of ['start_screening', 'screen_to_review'] as const)
      await pipeline.transition({ applicationId: id, event, actor: SYSTEM });
    await pipeline.transition({
      applicationId: id,
      event: 'review_decline',
      actor: hr,
      reason: 'Missing required subject',
      decision: { stage: 'screening', outcome: 'decline' },
    });

    await t.db.execute(sql`DELETE FROM pipeline.candidates`);

    // Two unlinked rows for one job must not collide on the one-application-per-candidate rule.
    const rows = await t.db.execute(sql`SELECT candidate_id FROM pipeline.applications`);
    expect(rows.rows).toEqual([{ candidate_id: null }, { candidate_id: null }]);
    expect(await count('pipeline.decisions')).toBe(1);
    expect(await pipeline.getApplicationForUser(rahim.id, id)).toBeNull();
    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
    const again = await apply();
    expect(again.ok && again.value.created).toBe(true);
  });
});

describe('SEC-IDOR-01', () => {
  it('another candidate cannot see or re-upload the application', async () => {
    const id = await applied();
    expect(await pipeline.getApplicationForUser(karim.id, id)).toBeNull();
    expect(await pipeline.getApplicationsForUser(karim.id)).toEqual([]);
    const put = await pipeline.reuploadCv({
      user: karim,
      applicationId: id,
      cv: { bytes: PDF, fileName: 'a.pdf' },
    });
    expect(put.ok || put.error.code).toBe('not_found');
    expect(await pipeline.getApplicationForUser(rahim.id, 'not-a-uuid')).toBeNull();
    expect(await pipeline.getApplicationForUser(rahim.id, id)).toMatchObject({
      id,
      jobTitleEn: 'Officer',
      status: 'submitted',
      nextStep: 'wait_screening',
    });
  });

  it('re-upload works only in needs_text_cv and replaces the file', async () => {
    const id = await applied();
    const put = () =>
      pipeline.reuploadCv({ user: rahim, applicationId: id, cv: { bytes: DOCX, fileName: 'cv.docx' } });
    const early = await put();
    expect(early.ok || early.error.code).toBe('conflict');
    for (const event of ['start_screening', 'text_missing'] as const)
      await pipeline.transition({ applicationId: id, event, actor: SYSTEM });
    const r = await put();
    expect(r.ok && r.value.status).toBe('screening');
    const files = await t.db.execute(sql`SELECT mime FROM storage.files`);
    expect(files.rows).toHaveLength(1);
    expect(files.rows[0]!.mime).toContain('wordprocessingml');
  });
});

describe('JOB-01: rules lock at the first application', () => {
  const currentConfig = async () => {
    const job = await jobs.getJobForApplication('mio', clock.now());
    return (await jobs.getConfigVersion(job!.configVersionId))!;
  };
  const change = async () =>
    jobs.setJobConfig(admin, jobId, { ...(await currentConfig()), assessmentWindowDays: 9 });
  const pinned = async () =>
    (
      await t.db.execute(sql`SELECT a.job_config_version_id = j.current_config_version_id AS same
        FROM pipeline.applications a JOIN jobs.job_postings j ON j.id = a.job_posting_id`)
    ).rows;

  it('allows changes before the first application and refuses them after', async () => {
    expect((await change()).ok).toBe(true);
    await applied();
    const after = await change();
    expect(after.ok || after.error.code).toBe('conflict');
    await applied(karim);
    expect(await pinned()).toEqual([{ same: true }, { same: true }]);
  });

  it('a change racing the first application never leaves it on outdated rules', async () => {
    const next = { ...(await currentConfig()), assessmentWindowDays: 9 };
    await Promise.all([apply(), jobs.setJobConfig(admin, jobId, next)]);
    expect(await pinned()).toEqual([{ same: true }]);
  });

  it('a rejected application does not lock the rules', async () => {
    await apply(rahim, new Date(CLOSES));
    expect((await change()).ok).toBe(true);
  });
});
