import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { GUARDED_EVENTS } from '@/modules/pipeline/domain/guards';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createJobsRuntime, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { type Clock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { registerGuards } from './application/guards';
import { createOutcome, type Outcome } from './application/outcome';
import { registerTimers } from './application/timers';
import { bookings, panelScores, vivaSlots } from './infrastructure/schema';

const DAY = 86_400_000;
let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let outcome: Outcome;
const now = new Date('2026-12-20T12:00:00.000Z');
const clock: Clock = { now: () => now };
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
const CHAIR = user(U(1), 'panel');
const B = user(U(2), 'panel');
const C = user(U(3), 'panel');
const HR = user(U(5), 'hr_recruiter');
const ADMIN = user(U(6), 'hr_admin');
const SYS = user(U(7), 'sys_admin');
const CAND = user(U(8), 'candidate');
const roles = new Map([CHAIR, B, C, HR, ADMIN, SYS, CAND].map((u) => [u.id, u.role]));
const identity = {
  getRoles: async (ids: string[]) => new Map(ids.filter((i) => roles.has(i)).map((i) => [i, roles.get(i)!])),
} as never;
const jobs = {
  getConfigVersion: async () => ({ vivaBookingWindowDays: 7 }),
  getJobTitles: async () => new Map([[JOB, { titleBn: 'x', titleEn: 'x' }]]),
} as never;
const REASON = 'Chair judged the candidate on the day';
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);
const q = async (s: string) => (await t.db.execute(sql.raw(s))).rows;
const status = async () => String((await q(`SELECT status FROM pipeline.applications`))[0]!.status);
const transitioned = async () =>
  Number(
    (await q(`SELECT count(*)::int AS n FROM trust.audit_log WHERE action='application.transitioned'`))[0]!.n,
  );

let bookingId: string;
let applicationId: string;

async function seed() {
  const [cand] = await t.db
    .insert(candidates)
    .values({
      userId: CAND.id,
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
      status: 'viva_scheduled',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: now,
      submittedAt: now,
      statusChangedAt: new Date('2026-12-01T00:00:00Z'),
    })
    .returning({ id: applications.id });
  applicationId = a!.id;
  const [s] = await t.db
    .insert(vivaSlots)
    .values({
      jobPostingId: JOB,
      startsAt: new Date('2026-12-20T10:00:00Z'),
      endsAt: new Date('2026-12-20T11:00:00Z'),
      location: 'HQ',
      room: 'R1',
      panelUserIds: [CHAIR.id, B.id, C.id],
      chairUserId: CHAIR.id,
      createdBy: HR.id,
    })
    .returning({ id: vivaSlots.id });
  const [b] = await t.db
    .insert(bookings)
    .values({ slotId: s!.id, applicationId })
    .returning({ id: bookings.id });
  bookingId = b!.id;
}
const allSheets = async () => {
  for (const m of [CHAIR, B, C])
    await t.db.insert(panelScores).values({
      bookingId,
      memberId: m.id,
      ratings: { knowledge: 3, communication: 3, problem_solving: 3, role_fit: 3 },
      comment: 'c',
      recommendation: 'advance',
    });
};

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    jobs,
    notify: {},
    files: {},
  } as never);
  registerGuards(pipeline.guards, { db: t.db, clock, identity });
  registerTimers(rt, { db: t.db, clock, audit, pipeline, jobs } as never);
  outcome = createOutcome({ db: t.db, clock, audit, pipeline });
  await rt.start({ worker: false });
}, 120_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.panel_scores, scheduling.bookings, scheduling.viva_slots, pipeline.decisions, pipeline.applications, pipeline.candidates CASCADE',
  );
  await c.query('DELETE FROM pgboss.job');
  await c.end();
  await seed();
});

describe('G1/G2: who may record the outcome, matrix of roles', () => {
  it.each([
    ['candidate', CAND, 'forbidden'],
    ['panel non-chair', B, 'forbidden'],
    ['panel chair', CHAIR, 'ok'],
    ['hr_recruiter', HR, 'ok'],
    ['hr_admin', ADMIN, 'ok'],
    ['sys_admin', SYS, 'forbidden'],
  ])('%s with every sheet in', async (_n, u, expected) => {
    await allSheets();
    expect(code(await outcome.record(u, { bookingId, outcome: 'selected', reason: REASON }))).toBe(expected);
    expect(await status()).toBe(expected === 'ok' ? 'selected' : 'viva_scheduled');
  });

  it.each([
    ['panel chair', CHAIR],
    ['hr_recruiter', HR],
    ['hr_admin', ADMIN],
  ])('%s with a sheet missing: nothing changes', async (_n, u) => {
    await t.db
      .insert(panelScores)
      .values({ bookingId, memberId: CHAIR.id, ratings: {}, recommendation: 'advance' });
    expect(code(await outcome.record(u, { bookingId, outcome: 'not_selected', reason: REASON }))).toBe(
      'conflict',
    );
    expect(await status()).toBe('viva_scheduled');
    expect(await q(`SELECT 1 FROM pipeline.decisions`)).toHaveLength(0);
  });
});

describe('G4: only code under scheduling can pass a guarded event', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory()
        ? walk(p)
        : p.endsWith('.ts') && !/\.(int\.)?test\.ts$/.test(p)
          ? [p]
          : [];
    });
  const files = walk('src').map((f) => f.split(path.sep).join('/'));
  const OFFER_EVENTS = ['send_offer', 'accept_offer', 'decline_offer', 'withdraw_offer'];
  const ownerOf = (e: string) => (OFFER_EVENTS.includes(e) ? 'onboarding' : 'scheduling');
  const quoted = (e: string) => new RegExp(`['"\`]${e}['"\`]`);

  it('scans a non-trivial number of files', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it.each([...GUARDED_EVENTS])(
    'no source outside its owning module mentions %s, except the pipeline table and guard list',
    (e) => {
      const outside = files.filter((f) => !f.startsWith(`src/modules/${ownerOf(e)}/`));
      const allowed = ['src/modules/pipeline/domain/transitions.ts', 'src/modules/pipeline/domain/guards.ts'];
      const hits = outside.filter((f) => !allowed.includes(f) && quoted(e).test(readFileSync(f, 'utf8')));
      expect(hits).toEqual([]);
    },
  );

  it('the generic decisions route accepts only advance and decline', () => {
    const src = readFileSync('src/app/api/v1/staff/applications/[id]/decisions/route.ts', 'utf8');
    expect(src).toContain("z.enum(['advance', 'decline'])");
    for (const e of GUARDED_EVENTS) expect(src).not.toContain(e);
  });
});

describe('G5: every viva-stage transition is audited once and the chain verifies', () => {
  it('no-show, reopen, window restart, lapse, and a second reopen refused', async () => {
    const start = await transitioned();
    await outcome.recordNoShow(CHAIR, bookingId);
    expect(await transitioned()).toBe(start + 1);
    expect(await status()).toBe('lapsed');

    expect(code(await outcome.reopen(HR, { applicationId, reason: REASON }))).toBe('ok');
    expect(await transitioned()).toBe(start + 2);
    expect(
      (await q(`SELECT reopened_at FROM scheduling.bookings WHERE id='${bookingId}'`))[0]!.reopened_at,
    ).not.toBeNull();

    // The reopened window restarts: delivering the transition event publishes a fresh close timer.
    const [ev] = await q(
      `SELECT data FROM pgboss.job WHERE name='scheduling.timers' AND data->>'type'='ApplicationTransitioned' AND data->'payload'->>'to'='viva_invited'`,
    );
    await rt.deliver('scheduling.timers', ev!.data as DomainEvent);
    const [timer] = await q(
      `SELECT data, start_after FROM pgboss.job WHERE name='scheduling.timers' AND data->>'type'='VivaBookingWindowClosed'`,
    );
    expect(new Date(timer!.start_after as string)).toEqual(new Date(now.getTime() + 7 * DAY));

    // Nobody books; the timer lapses it; a second reopen must be refused.
    await rt.deliver('scheduling.timers', timer!.data as DomainEvent);
    expect(await status()).toBe('lapsed');
    expect(await transitioned()).toBe(start + 3);
    expect(code(await outcome.reopen(HR, { applicationId, reason: REASON }))).toBe('conflict');
    expect(await status()).toBe('lapsed');
    expect(await transitioned()).toBe(start + 3);

    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
  });

  it('complete, select: two transitions, two entries, chain intact', async () => {
    await allSheets();
    const start = await transitioned();
    expect(code(await outcome.record(CHAIR, { bookingId, outcome: 'selected', reason: REASON }))).toBe('ok');
    expect(await transitioned()).toBe(start + 2);
    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
  });
});
