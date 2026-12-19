import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createAuditWriter } from '@/shared/audit';
import { fixedClock } from '@/shared/kernel';
import { applications } from '@/modules/pipeline/infrastructure/schema';
import { lockStatus } from '@/modules/pipeline/application/queries';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createScoring, type Scoring } from './application/scoring';
import { createSlots } from './application/slots';
import { bookings, vivaSlots } from './infrastructure/schema';

let t: TestDb;
let scoring: Scoring;
const clock = fixedClock('2026-12-20T12:00:00.000Z');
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
const A = user(U(1), 'panel');
const B = user(U(2), 'panel');
const C = user(U(3), 'panel');
const OUTSIDER = user(U(4), 'panel');
const HR = user(U(5), 'hr_recruiter');
const ratings = { knowledge: 5, communication: 4, problem_solving: 3, role_fit: 2 };
const sheet = (bookingId: string, recommendation = 'advance') => ({
  bookingId,
  ratings,
  comment: 'secret note',
  recommendation,
});

let bookingId: string;
let applicationId: string;

async function seed(status = 'viva_scheduled') {
  const [a] = await t.db
    .insert(applications)
    .values({
      jobPostingId: JOB,
      jobConfigVersionId: JOB,
      status: status as 'viva_scheduled',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: clock.now(),
      submittedAt: clock.now(),
      statusChangedAt: clock.now(),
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
      panelUserIds: [A.id, B.id, C.id],
      chairUserId: A.id,
      createdBy: HR.id,
    })
    .returning({ id: vivaSlots.id });
  const [b] = await t.db
    .insert(bookings)
    .values({ slotId: s!.id, applicationId })
    .returning({ id: bookings.id });
  bookingId = b!.id;
}

beforeAll(async () => {
  t = await startTestDb();
  scoring = createScoring({ db: t.db, clock, audit: createAuditWriter(clock), lockStatus });
}, 120_000);
afterAll(async () => {
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE scheduling.panel_scores, scheduling.bookings, scheduling.viva_slots, pipeline.applications CASCADE',
  );
  await c.end();
  await seed();
});

const count = async () =>
  Number((await t.db.execute(sql`SELECT count(*) AS n FROM scheduling.panel_scores`)).rows[0]!.n);

describe('INT-VIVA-SCORING', () => {
  it('refuses a sheet before the slot starts, accepts it at exactly the start', async () => {
    const startsAt = new Date('2026-12-20T12:00:00.000Z');
    await t.db.update(vivaSlots).set({ startsAt, endsAt: new Date('2026-12-20T13:00:00.000Z') });
    const early = createScoring({
      db: t.db,
      clock: fixedClock('2026-12-20T11:59:59.999Z'),
      audit: createAuditWriter(clock),
      lockStatus,
    });
    expect(await early.submit(A, sheet(bookingId))).toMatchObject({
      ok: false,
      error: { code: 'conflict', details: { reason: 'slot_not_started' } },
    });
    expect(await count()).toBe(0);
    expect((await scoring.submit(A, sheet(bookingId))).ok).toBe(true);
  });

  it('rejects ratings outside 1-5 and missing criteria', async () => {
    for (const bad of [
      { ...ratings, knowledge: 6 },
      { ...ratings, role_fit: 0 },
      { ...ratings, knowledge: 2.5 },
      { knowledge: 3 },
    ]) {
      const r = await scoring.submit(A, { ...sheet(bookingId), ratings: bad });
      expect(r).toMatchObject({ ok: false, error: { code: 'validation_failed' } });
    }
    expect(await count()).toBe(0);
  });

  it('refuses non-panel roles and hides the booking from a non-member', async () => {
    expect(await scoring.submit(HR, sheet(bookingId))).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(await scoring.submit(OUTSIDER, sheet(bookingId))).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(await scoring.read(OUTSIDER, bookingId)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(await scoring.read(user(U(6), 'sys_admin'), bookingId)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('a second submit is a conflict and leaves the stored sheet unchanged', async () => {
    expect((await scoring.submit(A, sheet(bookingId, 'advance'))).ok).toBe(true);
    expect(await scoring.submit(A, sheet(bookingId, 'not_advance'))).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    const rows = (await t.db.execute(sql`SELECT recommendation FROM scheduling.panel_scores`)).rows;
    expect(rows).toEqual([{ recommendation: 'advance' }]);
  });

  it('the app role cannot UPDATE or DELETE a score', async () => {
    await scoring.submit(A, sheet(bookingId));
    const app = new Client({ connectionString: t.appUrl });
    await app.connect();
    await expect(app.query(`UPDATE scheduling.panel_scores SET recommendation='hold'`)).rejects.toMatchObject(
      { code: '42501' },
    );
    await expect(app.query(`DELETE FROM scheduling.panel_scores`)).rejects.toMatchObject({ code: '42501' });
    await app.end();
  });

  it('removeMember racing the member own submit never leaves a sheet from a removed member (H1)', async () => {
    const audit = createAuditWriter(clock);
    const slots = createSlots({
      db: t.db,
      clock,
      audit,
      identity: { getRoles: async () => new Map([[HR.id, 'hr_recruiter']]) } as never,
    });
    const [slotRow] = await t.db.select({ id: vivaSlots.id }).from(vivaSlots);
    for (let i = 0; i < 6; i++) {
      const c = new Client({ connectionString: t.migratorUrl });
      await c.connect();
      await c.query('TRUNCATE scheduling.panel_scores');
      await c.query('UPDATE scheduling.viva_slots SET panel_user_ids = $1::uuid[]', [[A.id, B.id, C.id]]);
      await c.end();
      const [rm, sub] = await Promise.all([
        slots.removeMember(HR, { slotId: slotRow!.id, memberId: C.id }),
        scoring.submit(C, sheet(bookingId)),
      ]);
      const [row] = (await t.db.execute(sql`SELECT panel_user_ids FROM scheduling.viva_slots`)).rows as {
        panel_user_ids: string[];
      }[];
      const n = (await t.db.execute(sql`SELECT 1 FROM scheduling.panel_scores WHERE member_id = ${C.id}`))
        .rows.length;
      expect(rm.ok && sub.ok).toBe(false);
      expect(rm.ok ? n === 0 : row!.panel_user_ids.includes(C.id)).toBe(true);
    }
  });

  it('a member sees others only after submitting; HR only when every sheet is in', async () => {
    await scoring.submit(B, sheet(bookingId));
    const before = await scoring.read(A, bookingId);
    expect(before).toMatchObject({
      ok: true,
      value: { own: null, others: null, submittedCount: 1, panelSize: 3 },
    });
    await scoring.submit(A, sheet(bookingId));
    const after = await scoring.read(A, bookingId);
    expect(after.ok && after.value.others?.map((s) => s.memberId)).toEqual([B.id]);
    expect(after.ok && after.value.own?.memberId).toBe(A.id);
    expect(await scoring.read(HR, bookingId)).toMatchObject({
      ok: true,
      value: { own: null, others: null, submittedCount: 2 },
    });
    await scoring.submit(C, sheet(bookingId));
    const all = await scoring.read(HR, bookingId);
    expect(all.ok && all.value.others).toHaveLength(3);
  });

  it('HR sees partial sheets once the booking is completed', async () => {
    await scoring.submit(A, sheet(bookingId));
    await t.db.execute(sql`UPDATE scheduling.bookings SET status='completed' WHERE id=${bookingId}`);
    const r = await scoring.read(HR, bookingId);
    expect(r.ok && r.value.others).toHaveLength(1);
  });

  it('refuses a submit once the booking is closed or the application has moved on', async () => {
    await t.db.execute(sql`UPDATE scheduling.bookings SET status='completed' WHERE id=${bookingId}`);
    expect(await scoring.submit(A, sheet(bookingId))).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    await t.db.execute(sql`UPDATE scheduling.bookings SET status='active' WHERE id=${bookingId}`);
    await t.db.execute(sql`UPDATE pipeline.applications SET status='selected' WHERE id=${applicationId}`);
    expect(await scoring.submit(A, sheet(bookingId))).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('unanimous advance recommendations leave the application viva_scheduled', async () => {
    for (const m of [A, B, C]) expect((await scoring.submit(m, sheet(bookingId, 'advance'))).ok).toBe(true);
    const [row] = (
      await t.db.execute(sql`SELECT status FROM pipeline.applications WHERE id=${applicationId}`)
    ).rows;
    expect(row).toEqual({ status: 'viva_scheduled' });
  });

  it('audits the submission without the comment', async () => {
    await scoring.submit(A, sheet(bookingId));
    const rows = (
      await t.db.execute(
        sql`SELECT data FROM trust.audit_log WHERE action='viva.score_submitted' AND entity_id=${bookingId}`,
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain('secret note');
    expect(rows[0]!.data).toMatchObject({ memberId: A.id, recommendation: 'advance' });
  });
});
