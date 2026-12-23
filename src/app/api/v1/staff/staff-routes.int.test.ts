import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import { createScreeningReader, createScreeningSummaries, screenings } from '@/modules/evaluation';
import type { SessionUser } from '@/modules/identity';
import { createJobs, TEMPLATE_DEFAULTS } from '@/modules/jobs';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline, staffQueue, type Pipeline } from '@/modules/pipeline';
import { proxy } from '@/proxy';
import { createAuditWriter } from '@/shared/audit';
import { createIdempotency } from '@/shared/http/idempotency';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { fixedClock, SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { FORM, PDF } from '../../../../../tests/helpers/cv';
import { startTestDb, type TestDb } from '../../../../../tests/helpers/db';
import { POST } from './applications/[id]/decisions/route';
import { GET } from './queue/route';

let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let appId: string;
let session: SessionUser | null = null;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};
const user = (role: string, over: Partial<SessionUser> = {}): SessionUser =>
  ({
    id: admin.id,
    sessionId: 's',
    email: 'hr@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
    ...over,
  }) as SessionUser;

const ORIGIN = 'http://localhost:3000';
const get = () => GET(new Request(`${ORIGIN}/api/v1/staff/queue`));
const post = (
  body: unknown,
  headers: Record<string, string> = { 'idempotency-key': crypto.randomUUID() },
  id = appId,
) =>
  POST(
    new Request(`${ORIGIN}/api/v1/staff/applications/${id}/decisions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) } as never,
  );
const good = { outcome: 'advance', reason: 'Clear evidence of skills', expectedVersion: 3 };
const rows = async (q: string) => (await t.db.execute(sql.raw(q))).rows;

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
  // Only what the two routes touch: a fake session lookup in front of the real queue service.
  (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
    identity: { getSessionUser: async () => session } as unknown as Container['identity'],
    idempotent: createIdempotency(t.db, clock),
    staffQueue: staffQueue({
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
      appUrl: ORIGIN,
    }),
  };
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
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  session = user('hr_recruiter');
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
  await pipeline.transition({ applicationId: appId, event: 'start_screening', actor: SYSTEM });
  await pipeline.transition({ applicationId: appId, event: 'screen_to_review', actor: SYSTEM });
  await t.db.insert(screenings).values({
    applicationId: appId,
    redactedText: '[NAME] studied at [UNIVERSITY]. Built reports.',
    eligibility: { eligible: true, failed: [] },
    reasons: [{ id: 'k', rating: 3, evidence: ['Built reports'], reason: 'Good' }],
    fitScore: 67,
    aiBand: 'borderline',
    band: 'borderline',
    reviewReason: 'borderline',
  });
});

describe('INT-STAFF-ROUTES', () => {
  it('unauthenticated -> 401', async () => {
    session = null;
    for (const res of [await get(), await post(good)]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: 'unauthenticated' });
    }
  });

  it('candidate and panel roles -> 403', async () => {
    for (const role of ['candidate', 'panel']) {
      session = user(role);
      for (const res of [await get(), await post(good)]) {
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'forbidden' });
      }
    }
  });

  it('staff without MFA -> 403 mfa_required', async () => {
    session = user('hr_recruiter', { mfaVerified: false });
    for (const res of [await get(), await post(good)]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ reason: 'mfa_required' });
    }
  });

  it('recruiter gets the queue and no personal data anywhere in the response', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text).data).toHaveLength(1);
    expect(JSON.parse(text).data[0]).toMatchObject({ jobTitleEn: 'Officer' });
    for (const pii of [
      FORM.fullName,
      'Rahim',
      'Uddin',
      rahim.email,
      FORM.phone,
      FORM.university,
      FORM.district,
    ])
      expect(text).not.toContain(pii);
  });

  it('malformed queue query -> 400 validation_failed', async () => {
    for (const qs of ['limit=abc', 'limit=0', 'limit=101', 'jobId=nope', `cursor=${'x'.repeat(201)}`]) {
      const res = await GET(new Request(`${ORIGIN}/api/v1/staff/queue?${qs}`));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'validation_failed' });
    }
  });

  it('decision needs an Idempotency-Key', async () => {
    const res = await post(good, {});
    expect(res.status).toBe(400);
    expect(await rows('SELECT 1 FROM pipeline.decisions')).toHaveLength(0);
  });

  it('short reason -> 400 validation_failed', async () => {
    const res = await post({ ...good, reason: 'short' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'validation_failed' });
  });

  it('stale expectedVersion -> 409 conflict_version', async () => {
    const res = await post({ ...good, expectedVersion: 99 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'conflict_version' });
  });

  it('replaying the same Idempotency-Key returns the same result with one transition', async () => {
    const h = { 'idempotency-key': crypto.randomUUID() };
    const a = await post(good, h);
    const b = await post(good, h);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(await b.json()).toEqual(await a.json());
    // P2-09: the same person loses the stored answer with their second factor or their role.
    session = user('hr_admin', { mfaVerified: false });
    expect((await post(good, h)).status).toBe(403);
    session = user('candidate');
    expect((await post(good, h)).status).toBe(403);
    // Nor does the same key give it to anybody else.
    session = null;
    expect((await post(good, h)).status).toBe(401);
    session = user('candidate', { id: rahim.id });
    expect((await post(good, h)).status).toBe(403);
    expect(await rows('SELECT 1 FROM pipeline.decisions')).toHaveLength(1);
  });

  it('malformed application id -> 404', async () => {
    const res = await post(good, undefined, 'not-a-uuid');
    expect(res.status).toBe(404);
  });

  it('cross-origin POST is refused by the proxy with 403', () => {
    // The origin check lives in the proxy, not the route; give it a minimal valid config.
    const env = {
      APP_ENV: 'test',
      APP_URL: ORIGIN,
      DATABASE_URL: 'x',
      DATABASE_MIGRATOR_URL: 'x',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
      AI_DATA_CLASS: 'synthetic',
      SMTP_HOST: 'h',
      SMTP_PORT: '25',
      MAIL_FROM: 'a@b.test',
      AUDIT_ANCHOR_EMAIL: 'a@b.test',
    };
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const res = proxy(
      new NextRequest(`${ORIGIN}/api/v1/staff/applications/${appId}/decisions`, {
        method: 'POST',
        headers: { origin: 'https://evil.example' },
      }),
    );
    expect(res.status).toBe(403);
  });
});
