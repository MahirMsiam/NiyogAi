import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { composeFeedback } from '@/container-feedback';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline } from '@/modules/pipeline';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createVivaFeedback } from '@/modules/scheduling/application/viva-feedback';
import { buildNotSelected } from '@/modules/scheduling/domain/viva-report';
import { vivaFeedback } from '@/modules/scheduling/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { createIdempotency } from '@/shared/http/idempotency';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { DomainError, err, type Clock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../../../../tests/helpers/db';
import { GET as readFeedback } from '../../feedback/[applicationId]/route';
import { GET as list } from './route';
import { POST as release } from './[applicationId]/release/route';

const now = new Date('2026-12-20T12:00:00.000Z');
const clock: Clock = { now: () => now };
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORIGIN = 'http://localhost:3000';
const JOB = U(900);
const person = (id: string, role: string): SessionUser =>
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

let t: TestDb;
let rt: JobsRuntime;
let session: SessionUser | null = null;
let appId: string;
let n = 0; // the route limiter is per user id
const as = (role: string) => (session = person(U(1000 + n++), role));
const rows = async (q: ReturnType<typeof sql>) => (await t.db.execute(q)).rows;
const status = async () =>
  (await rows(sql`SELECT status FROM scheduling.viva_feedback`)).map((r) => r.status);
const getList = () =>
  list(new Request(`${ORIGIN}/api/v1/staff/viva-feedback`), { params: Promise.resolve({}) });
const post = (id = appId, key = crypto.randomUUID()) =>
  release(
    new Request(`${ORIGIN}/api/v1/staff/viva-feedback/${id}/release`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'idempotency-key': key },
      body: '{}',
    }),
    { params: Promise.resolve({ applicationId: id }) } as never,
  );
const getOwn = (id = appId) =>
  readFeedback(new Request(`${ORIGIN}/api/v1/feedback/${id}`), {
    params: Promise.resolve({ applicationId: id }),
  } as never);

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const jobs = {
    getJobSchedule: async () => ({ titleBn: 'x', titleEn: 'Officer', closesAt: now }),
    getJobTitles: async () => new Map(),
  } as never;
  const pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    jobs,
    notify: {},
    files: {},
  } as never);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  const viva = createVivaFeedback({
    db: t.db,
    clock,
    audit,
    notify,
    appUrl: ORIGIN,
    jobs,
    identity: { getEmail: async () => 'c@x.test' },
    pipeline,
  });
  await rt.start({ worker: false });
  (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
    identity: { getSessionUser: async () => session } as unknown as Container['identity'],
    idempotent: createIdempotency(t.db, clock),
    scheduling: { vivaFeedback: viva } as unknown as Container['scheduling'],
    feedback: composeFeedback(
      { getForUser: async () => err(new DomainError('not_found', 'none')) },
      viva,
    ) as unknown as Container['feedback'],
  };
}, 120_000);
afterAll(async () => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
  await rt?.stop();
  await t?.stop();
});

beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.viva_feedback, notify.emails, pipeline.applications, pipeline.candidates CASCADE',
  );
  await c.end();
  const [cand] = await t.db
    .insert(candidates)
    .values({
      userId: U(8),
      fullName: 'Rahim',
      phone: '01700000000',
      district: 'Dhaka',
      university: 'DU',
      preferredLocale: 'en',
    })
    .returning({ id: candidates.id });
  const [a] = await t.db
    .insert(applications)
    .values({
      candidateId: cand!.id,
      jobPostingId: JOB,
      jobConfigVersionId: JOB,
      status: 'not_selected',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: now,
      submittedAt: now,
      statusChangedAt: now,
    })
    .returning({ id: applications.id });
  appId = a!.id;
  await t.db.insert(vivaFeedback).values({
    applicationId: appId,
    kind: 'not_selected',
    report: buildNotSelected({ language: 'en', averages: null }),
  });
});

describe('staff viva-feedback routes', () => {
  it('anonymous -> 401 on both routes', async () => {
    session = null;
    expect((await getList()).status).toBe(401);
    expect((await post()).status).toBe(401);
  });

  it.each([['candidate'], ['panel'], ['sys_admin']])('%s -> 403 and the draft is unchanged', async (role) => {
    as(role);
    expect((await getList()).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect(await status()).toEqual(['draft']);
  });

  it('hr_recruiter lists, releases once, replays by key, and refuses a new key', async () => {
    as('hr_recruiter');
    const l = await getList();
    expect(l.status).toBe(200);
    expect(JSON.stringify(await l.json())).toContain(appId);
    const key = crypto.randomUUID();
    const first = await post(appId, key);
    expect(first.status).toBe(200);
    const replay = await post(appId, key);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(await first.json());
    expect(await rows(sql`SELECT 1 FROM notify.emails WHERE template = 'feedback_ready'`)).toHaveLength(1);
    expect((await post()).status).toBe(409);
  });

  it('unknown and malformed ids -> 404', async () => {
    as('hr_admin');
    expect((await post(U(777))).status).toBe(404);
    expect((await post('not-a-uuid')).status).toBe(404);
  });

  it('every POST under staff/viva-feedback uses vivaRoute with post: true', () => {
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : e.name === 'route.ts' ? [path.join(d, e.name)] : [],
      );
    const posts = walk('src/app/api/v1/staff/viva-feedback').filter((f) =>
      /export const POST\b/.test(readFileSync(f, 'utf8')),
    );
    expect(posts.length).toBeGreaterThan(0);
    for (const f of posts) expect(readFileSync(f, 'utf8')).toMatch(/vivaRoute\([\s\S]*post:\s*true/);
  });
});

describe('GET /feedback/{id} (composed)', () => {
  it('a draft is 404 for the owner; released gives kind not_selected; another candidate 404', async () => {
    session = person(U(8), 'candidate');
    expect((await getOwn()).status).toBe(404);
    as('hr_admin');
    expect((await post()).status).toBe(200);
    session = person(U(8), 'candidate');
    const ok = await getOwn();
    expect(ok.status).toBe(200);
    expect(JSON.stringify(await ok.json())).toContain('"kind":"not_selected"');
    session = person(U(9), 'candidate');
    expect((await getOwn()).status).toBe(404);
  });
});
