import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { lockStatus } from '@/modules/pipeline/application/queries';
import { applications } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { createIdempotency } from '@/shared/http/idempotency';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { type Clock } from '@/shared/kernel';
import { POST as noShow } from '../../app/api/v1/staff/bookings/[id]/no-show/route';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { registerGuards } from './application/guards';
import { createOutcome, type Outcome } from './application/outcome';
import { createScoring, type Scoring } from './application/scoring';
import { createSlots } from './application/slots';
import { bookings, panelScores, vivaSlots } from './infrastructure/schema';

let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let outcome: Outcome;
let scoring: Scoring;
let failOn: string | null = null;
let baseSeq = 0;
let now = new Date('2026-12-20T12:00:00.000Z');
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
const OUTSIDER = user(U(4), 'panel');
const HR = user(U(5), 'hr_recruiter');
const ADMIN = user(U(6), 'hr_admin');
const SYS = user(U(7), 'sys_admin');
const CAND = user(U(8), 'candidate');
const roles = new Map([CHAIR, B, C, OUTSIDER, HR, ADMIN, SYS, CAND].map((u) => [u.id, u.role]));
const identity = {
  getRoles: async (ids: string[]) => new Map(ids.filter((i) => roles.has(i)).map((i) => [i, roles.get(i)!])),
} as never;
const R = (n: number) => ({ knowledge: n, communication: n, problem_solving: n, role_fit: n });
const REASON = 'Chair judged the candidate on the day';
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);
const q = async (s: string) => (await t.db.execute(sql.raw(s))).rows;
const status = async () => String((await q(`SELECT status FROM pipeline.applications`))[0]!.status);

let bookingId: string;
let applicationId: string;

const sheetRow = (memberId: string, n: number, recommendation = 'advance') => ({
  bookingId,
  memberId,
  ratings: R(n),
  comment: 'private comment',
  recommendation,
});
async function seed(startsAt = '2026-12-20T10:00:00Z') {
  const [a] = await t.db
    .insert(applications)
    .values({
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
  const start = new Date(startsAt);
  const [s] = await t.db
    .insert(vivaSlots)
    .values({
      jobPostingId: JOB,
      startsAt: start,
      endsAt: new Date(start.getTime() + 3_600_000),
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
const allSheets = async (n = 3) => {
  for (const [i, m] of [CHAIR, B, C].slice(0, n).entries())
    await t.db.insert(panelScores).values(sheetRow(m.id, i + 1));
};

function build(audit: AuditWriter, guards: boolean) {
  const p = createPipeline({ db: t.db, clock, audit, publisher: rt.publisher } as never);
  if (guards) registerGuards(p.guards, { db: t.db, clock, identity });
  return { p, o: createOutcome({ db: t.db, clock, audit, pipeline: p }) };
}

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  await rt.start({ worker: false });
  const real = createAuditWriter(clock);
  const audit: AuditWriter = {
    append: async (tx, e) => {
      if (failOn === e.action) throw new Error('audit down');
      return real.append(tx, e);
    },
  };
  ({ p: pipeline, o: outcome } = build(audit, true));
  scoring = createScoring({ db: t.db, clock, audit, lockStatus });
}, 120_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
async function reset() {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.panel_scores, scheduling.bookings, scheduling.viva_slots, pipeline.decisions, pipeline.applications CASCADE',
  );
  await c.end();
  await seed();
  baseSeq = Number((await q(`SELECT coalesce(max(seq),0) AS m FROM trust.audit_log`))[0]!.m);
}
beforeEach(async () => {
  failOn = null;
  now = new Date('2026-12-20T12:00:00.000Z');
  await reset();
});

const record = (u: SessionUser, outcomeValue: 'selected' | 'not_selected' = 'selected', reason = REASON) =>
  outcome.record(u, { bookingId, outcome: outcomeValue, reason });
const untouched = async () => {
  expect(await status()).toBe('viva_scheduled');
  expect(await q(`SELECT 1 FROM pipeline.decisions`)).toHaveLength(0);
  expect(await q(`SELECT status FROM scheduling.bookings`)).toEqual([{ status: 'active' }]);
  expect(
    await q(
      `SELECT 1 FROM trust.audit_log WHERE seq > ${baseSeq} AND action IN ('viva.outcome_recorded','application.transitioned')`,
    ),
  ).toHaveLength(0);
};

describe('G1: only the chair or HR decides', () => {
  it.each([
    ['a non-chair panel member', B],
    ['a panel user outside the slot', OUTSIDER],
    ['a candidate', CAND],
    ['sys_admin', SYS],
  ])('refuses %s and changes nothing', async (_n, u) => {
    await allSheets();
    expect(code(await record(u))).toBe('forbidden');
    await untouched();
  });

  it('refuses a non-chair even if the service role check is bypassed (guard alone)', async () => {
    await allSheets();
    const res = await t.db.transaction((tx) =>
      pipeline.transitionInTx(tx, {
        applicationId,
        event: 'complete_viva',
        actor: { type: 'human', id: B.id },
      }),
    );
    expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    await untouched();
  });

  it('refuses system and ai actors, and a human with no id', async () => {
    await allSheets();
    for (const actor of [
      { type: 'system', id: null },
      { type: 'ai', id: null },
      { type: 'human', id: null },
    ] as const) {
      const res = await t.db.transaction((tx) =>
        pipeline.transitionInTx(tx, { applicationId, event: 'complete_viva', actor }),
      );
      expect(res.ok).toBe(false);
    }
    await untouched();
  });

  it.each([
    ['the chair', CHAIR],
    ['hr_recruiter', HR],
    ['hr_admin', ADMIN],
  ])('lets %s record the outcome', async (_n, u) => {
    await allSheets();
    expect(code(await record(u, 'selected'))).toBe('ok');
    expect(await status()).toBe('selected');
    expect(await q(`SELECT status FROM scheduling.bookings`)).toEqual([{ status: 'completed' }]);
    expect(await q(`SELECT outcome, stage, actor_id FROM pipeline.decisions`)).toEqual([
      { outcome: 'selected', stage: 'viva', actor_id: u.id },
    ]);
  });

  it('refuses the outcome before the slot starts even with every sheet in, and allows it once started', async () => {
    await t.db.update(vivaSlots).set({
      startsAt: new Date('2026-12-20T14:00:00Z'),
      endsAt: new Date('2026-12-20T15:00:00Z'),
    });
    await allSheets();
    const r = await record(CHAIR);
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'conflict', details: { reason: 'slot_not_started' } },
    });
    await untouched();
    now = new Date('2026-12-20T14:00:00.000Z');
    expect(code(await record(CHAIR))).toBe('ok');
  });

  it('refuses a booking that is not active', async () => {
    await allSheets();
    await t.db.execute(sql`UPDATE scheduling.bookings SET status='cancelled'`);
    expect(code(await record(HR))).toBe('conflict');
    expect(await status()).toBe('viva_scheduled');
  });

  it('refuses when the booking named does not belong to the active one', async () => {
    await allSheets();
    expect(code(await outcome.record(HR, { bookingId: U(12345), outcome: 'selected', reason: REASON }))).toBe(
      'not_found',
    );
    expect(code(await outcome.record(HR, { bookingId: 'nope', outcome: 'selected', reason: REASON }))).toBe(
      'not_found',
    );
    await untouched();
  });
});

describe('G2: every sheet is in first', () => {
  it('names the count and changes nothing when a sheet is missing', async () => {
    await allSheets(2);
    const r = await record(HR);
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'conflict', message: '2 of 3 panel members have submitted' },
    });
    await untouched();
  });

  it('counts only current members: a sheet from a removed member cannot stand in for a missing one (H1)', async () => {
    await t.db.insert(panelScores).values(sheetRow(CHAIR.id, 1));
    await t.db.insert(panelScores).values(sheetRow(B.id, 2));
    await t.db.insert(panelScores).values(sheetRow(OUTSIDER.id, 3)); // removed after submitting; C has none
    expect(code(await record(HR))).toBe('conflict');
    const r = await scoring.read(HR, bookingId);
    expect(r).toMatchObject({ ok: true, value: { others: null, submittedCount: 2, panelSize: 3 } });
    await untouched();
  });

  it('refuses with no sheets at all, even for the chair', async () => {
    expect(code(await record(CHAIR, 'not_selected'))).toBe('conflict');
    await untouched();
  });

  it('is consistent when the last sheet races the record', async () => {
    for (let i = 0; i < 6; i++) {
      await reset();
      await allSheets(2);
      const [rec, sub] = await Promise.all([
        record(HR),
        scoring.submit(C, { bookingId, ratings: R(5), comment: 'late', recommendation: 'advance' }),
      ]);
      const stored = await q(`SELECT count(*)::int AS n FROM scheduling.panel_scores`);
      if (rec.ok) {
        expect(sub.ok).toBe(true);
        expect(stored[0]!.n).toBe(3);
        const [a] = await q(
          `SELECT data FROM trust.audit_log WHERE action='viva.outcome_recorded' AND seq > ${baseSeq}`,
        );
        expect((a!.data as { panelAverage: { knowledge: number } }).panelAverage.knowledge).toBe(2.7); // (1+2+5)/3
      } else {
        expect(rec.error.code).toBe('conflict');
        await untouched();
        expect(sub.ok).toBe(true); // refused record never blocks the sheet
      }
    }
  });
});

describe('G5: all or nothing', () => {
  it('a failure after the transitions leaves status, decision and booking unchanged', async () => {
    await allSheets();
    failOn = 'viva.outcome_recorded';
    await expect(record(HR)).rejects.toThrow('audit down');
    await untouched();
  });

  it('a short reason on the second transition rolls the first one back', async () => {
    await allSheets();
    expect(code(await record(HR, 'selected', 'too short'))).toBe('validation_failed');
    await untouched();
  });

  it('fails closed when no guard is registered', async () => {
    await allSheets();
    const { o } = build(createAuditWriter(clock), false);
    const r = await o.record(HR, { bookingId, outcome: 'selected', reason: REASON });
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'forbidden', details: { reason: 'guard_missing' } },
    });
    await untouched();
  });
});

describe('D7: the chair may decide against the panel, visibly', () => {
  it('allows it with a reason and audits average and outcome, never the comments', async () => {
    for (const m of [CHAIR, B, C]) await t.db.insert(panelScores).values(sheetRow(m.id, 1, 'not_advance'));
    expect(code(await record(CHAIR, 'selected'))).toBe('ok');
    const [a] = await q(
      `SELECT data FROM trust.audit_log WHERE action='viva.outcome_recorded' AND seq > ${baseSeq}`,
    );
    expect(a!.data).toMatchObject({
      outcome: 'selected',
      panelAverage: { knowledge: 1, communication: 1, problem_solving: 1, role_fit: 1 },
    });
    expect(JSON.stringify(a!.data)).not.toContain('private comment');
    expect(
      await q(
        `SELECT action FROM trust.audit_log WHERE action='application.transitioned' AND seq > ${baseSeq}`,
      ),
    ).toHaveLength(2);
  });

  it('refuses a reason of 9 characters', async () => {
    await allSheets();
    expect(code(await record(CHAIR, 'not_selected', '123456789'))).toBe('validation_failed');
    await untouched();
  });
});

describe('no-show and reopen (D5)', () => {
  it('refuses before the slot starts and records after it', async () => {
    await t.db.execute(
      sql`UPDATE scheduling.viva_slots SET starts_at='2026-12-20T15:00:00Z', ends_at='2026-12-20T16:00:00Z'`,
    );
    expect(code(await outcome.recordNoShow(B, bookingId))).toBe('conflict');
    await untouched();
    await t.db.execute(
      sql`UPDATE scheduling.viva_slots SET starts_at='2026-12-20T11:00:00Z', ends_at='2026-12-20T13:00:00Z'`,
    );
    expect(code(await outcome.recordNoShow(B, bookingId))).toBe('ok');
    expect(await status()).toBe('lapsed');
    expect(await q(`SELECT status FROM scheduling.bookings`)).toEqual([{ status: 'no_show' }]);
    expect(await audited(t.db, 'viva.no_show_recorded', bookingId)).toEqual([
      { actor: 'human', by: B.id, data: { bookingId, applicationId } },
    ]);
  });

  it('a member taken off the panel replays an empty answer, and nothing runs again (P2-09)', async () => {
    const audit = createAuditWriter(clock);
    (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
      identity: { getSessionUser: async () => B } as unknown as Container['identity'],
      idempotent: createIdempotency(t.db, clock),
      scheduling: { outcome } as unknown as Container['scheduling'],
    };
    onTestFinished(() => {
      delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
    });
    const send = (key: string) =>
      noShow(new Request('http://localhost/x', { method: 'POST', headers: { 'idempotency-key': key } }), {
        params: Promise.resolve({ id: bookingId }),
      });
    expect((await send('k')).status).toBe(200);
    const slotId = (await q(`SELECT id FROM scheduling.viva_slots`))[0]!.id as string;
    const slots = createSlots({ db: t.db, clock, audit, identity });
    expect(code(await slots.removeMember(HR, { slotId, memberId: B.id }))).toBe('ok');
    const again = await send('k');
    expect([again.status, await again.json()]).toEqual([200, {}]);
    expect((await send('other key')).ok).toBe(false);
    expect(await audited(t.db, 'viva.no_show_recorded', bookingId)).toHaveLength(1);
  });

  it('refuses a no-show once any sheet exists: the viva took place (M2)', async () => {
    await t.db.insert(panelScores).values(sheetRow(CHAIR.id, 3));
    expect(code(await outcome.recordNoShow(B, bookingId))).toBe('conflict');
    expect(code(await outcome.recordNoShow(HR, bookingId))).toBe('conflict');
    await untouched();
  });

  it('refuses non-panel, outsider, candidate and sys_admin', async () => {
    for (const u of [OUTSIDER, CAND, SYS])
      expect(code(await outcome.recordNoShow(u, bookingId))).toBe('forbidden');
    expect(await status()).toBe('viva_scheduled');
  });

  it('HR reopens once; the second no-show cannot be reopened; only HR may', async () => {
    await outcome.recordNoShow(CHAIR, bookingId);
    for (const u of [CHAIR, CAND, SYS]) {
      expect(code(await outcome.reopen(u, { applicationId, reason: REASON }))).toBe('forbidden');
    }
    expect(code(await outcome.reopen(HR, { applicationId, reason: 'short' }))).toBe('validation_failed');
    expect(await status()).toBe('lapsed');
    expect(code(await outcome.reopen(HR, { applicationId, reason: REASON }))).toBe('ok');
    expect(await status()).toBe('viva_invited');
    // The window restarts: statusChangedAt is the reopen time, which the timer matches against.
    expect((await q(`SELECT status_changed_at FROM pipeline.applications`))[0]!.status_changed_at).toEqual(
      now.toISOString().replace('T', ' ').replace('.000Z', '+00'),
    );
    expect(code(await outcome.reopen(HR, { applicationId, reason: REASON }))).toBe('conflict');
    // One entry: the refused calls left none.
    expect(await audited(t.db, 'viva.reopened', applicationId)).toEqual([
      { actor: 'human', by: HR.id, data: { applicationId } },
    ]);
    // Booked again, no-show again: now final.
    const [b2] = await t.db
      .insert(bookings)
      .values({ slotId: (await q(`SELECT id FROM scheduling.viva_slots`))[0]!.id as string, applicationId })
      .returning({ id: bookings.id });
    await t.db.execute(sql`UPDATE pipeline.applications SET status='viva_scheduled'`);
    expect(code(await outcome.recordNoShow(HR, b2!.id))).toBe('ok');
    expect(code(await outcome.reopen(ADMIN, { applicationId, reason: REASON }))).toBe('conflict');
    expect(await status()).toBe('lapsed');
  });
});
