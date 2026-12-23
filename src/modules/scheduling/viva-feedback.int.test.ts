import { Client } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, makeEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM, type Clock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createVivaFeedback, type VivaFeedback } from './application/viva-feedback';
import { bookings, panelScores, vivaFeedback, vivaSlots } from './infrastructure/schema';

const now = new Date('2026-12-20T12:00:00.000Z');
const clock: Clock = { now: () => now };
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const JOB = U(900);
const APP_URL = 'https://niyog.test';
const user = (id: string, role: string, mfaVerified = true): SessionUser =>
  ({
    id,
    sessionId: 's',
    email: 'x@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified,
  }) as SessionUser;
const CAND = user(U(8), 'candidate');
const OTHER = user(U(9), 'candidate');
const HR = user(U(5), 'hr_recruiter');
const ADMIN = user(U(6), 'hr_admin');
const SYS = user(U(7), 'sys_admin');
const PANEL = user(U(1), 'panel');
const SENTINEL_COMMENT = 'SENTINEL-COMMENT-9f3 she hesitated';
const SENTINEL_NAME = 'SENTINEL-NAME-Rahela';
const rating = (k: number, c: number, p: number, r: number) => ({
  knowledge: k,
  communication: c,
  problem_solving: p,
  role_fit: r,
});

let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let svc: VivaFeedback;
const port = createFakeEmailPort();
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);
const rows = async (q: ReturnType<typeof sql>) => (await t.db.execute(q)).rows;
const feedbackRows = () => t.db.select().from(vivaFeedback);
const emails = async () => rows(sql`SELECT idempotency_key, template FROM notify.emails`);

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const jobs = {
    getJobSchedule: async () => ({ titleBn: 'x', titleEn: 'Officer', closesAt: now }),
    getJobTitles: async () => new Map([[JOB, { titleBn: 'x', titleEn: 'x' }]]),
  } as never;
  pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    jobs,
    notify: {},
    files: {},
  } as never);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: port, clock });
  svc = createVivaFeedback({
    db: t.db,
    clock,
    audit,
    notify,
    appUrl: APP_URL,
    jobs,
    identity: { getEmail: async (id: string) => `${id.slice(-4)}@x.test` },
    pipeline,
  });
  rt.registerHandler('scheduling.viva-feedback', ['ApplicationTransitioned'], svc.onTransitioned);
  await rt.start({ worker: false });
}, 120_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});

let appId: string;
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE scheduling.viva_feedback, scheduling.panel_scores, scheduling.bookings, scheduling.viva_slots,
     notify.emails, trust.audit_log, pipeline.decisions, pipeline.applications, pipeline.candidates CASCADE`,
  );
  await c.query(`DELETE FROM identity."user" WHERE email LIKE '%@sentinel.test'`);
  await c.end();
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
});

const setStatus = (s: string) =>
  t.db
    .update(applications)
    .set({ status: s as never })
    .where(eq(applications.id, appId));
const deliver = (to: string, event?: string) =>
  rt.deliver(
    'scheduling.viva-feedback',
    makeEvent('ApplicationTransitioned', SYSTEM, { applicationId: appId, from: 'x', to, event }, clock),
  );

let slotN = 0;
/** A booking for the application with one sheet per rating set; returns the booking id. */
async function booking(
  status: 'completed' | 'no_show',
  sheets: ReturnType<typeof rating>[],
  comment?: string,
) {
  const [s] = await t.db
    .insert(vivaSlots)
    .values({
      jobPostingId: JOB,
      startsAt: new Date(now.getTime() + ++slotN * 3_600_000),
      endsAt: new Date(now.getTime() + ++slotN * 3_600_000),
      location: 'HQ',
      room: 'R1',
      panelUserIds: [U(1), U(2)],
      chairUserId: U(1),
      createdBy: HR.id,
    })
    .returning({ id: vivaSlots.id });
  const [b] = await t.db
    .insert(bookings)
    .values({ slotId: s!.id, applicationId: appId, status, closedAt: new Date(now.getTime() + slotN) })
    .returning({ id: bookings.id });
  for (const [i, ratings] of sheets.entries())
    await t.db.insert(panelScores).values({
      bookingId: b!.id,
      memberId: U(1 + i),
      ratings,
      comment: comment ?? null,
      recommendation: 'hold',
    });
  return b!.id;
}

describe('not_selected', () => {
  it('creates a draft from the averaged ratings and sends nothing', async () => {
    await booking('completed', [rating(5, 4, 3, 2), rating(3, 4, 3, 2)]);
    await deliver('not_selected', 'reject_candidate');
    const [row] = await feedbackRows();
    expect(row).toMatchObject({ kind: 'not_selected', status: 'draft', releasedAt: null });
    const r = row!.report;
    expect(r.kind === 'not_selected' && r.criteria.map((c) => c.band)).toEqual([
      'strong',
      'strong',
      'ok',
      'to_improve',
    ]);
    expect(await emails()).toHaveLength(0);
  });

  it('F1 sentinel: no comment, name, member id or digit reaches the report or the audit log', async () => {
    for (const [n, id] of [U(1), U(2)].entries())
      await t.db.execute(
        sql`INSERT INTO identity."user" (id, email, name) VALUES (${id}, ${`m${n}@sentinel.test`}, ${SENTINEL_NAME})`,
      );
    await booking('completed', [rating(5, 4, 3, 2), rating(3, 4, 3, 2)], SENTINEL_COMMENT);
    await deliver('not_selected', 'reject_candidate');
    const [{ report }] = (await rows(sql`SELECT report::text AS report FROM scheduling.viva_feedback`)) as [
      { report: string },
    ];
    expect(report).toContain('not_selected'); // a real row was read
    for (const bad of ['SENTINEL', SENTINEL_NAME, SENTINEL_COMMENT, U(1), U(2), 'hesitated'])
      expect(report).not.toContain(bad);
    expect(report).not.toMatch(/[0-9\u09E6-\u09EF]/);
    const audit = JSON.stringify(
      await rows(sql`SELECT data FROM trust.audit_log WHERE action = 'viva_feedback.created'`),
    );
    expect(audit).toContain('not_selected');
    for (const bad of ['SENTINEL', SENTINEL_NAME, SENTINEL_COMMENT, 'hesitated'])
      expect(audit).not.toContain(bad);
  });

  it('uses the completed booking after a no-show reschedule', async () => {
    await booking('no_show', [rating(1, 1, 1, 1), rating(1, 1, 1, 1)]);
    await booking('completed', [rating(5, 5, 5, 5), rating(5, 5, 5, 5)]);
    await deliver('not_selected', 'reject_candidate');
    const r = (await feedbackRows())[0]!.report;
    expect(r.kind === 'not_selected' && r.criteria.map((c) => c.band)).toEqual(Array(4).fill('strong'));
  });

  it('throws without a completed booking and writes nothing', async () => {
    await booking('no_show', [rating(1, 1, 1, 1)]);
    await expect(deliver('not_selected', 'reject_candidate')).rejects.toThrow();
    expect(await feedbackRows()).toHaveLength(0);
  });

  it('gives an empty criteria list when there are no sheets', async () => {
    await booking('completed', []);
    await deliver('not_selected', 'reject_candidate');
    expect((await feedbackRows())[0]!.report).toMatchObject({ kind: 'not_selected', criteria: [] });
  });

  it('is idempotent on redelivery; a second release is a conflict and sends one email', async () => {
    await booking('completed', [rating(3, 3, 3, 3)]);
    await deliver('not_selected', 'reject_candidate');
    await deliver('not_selected', 'reject_candidate');
    expect(await feedbackRows()).toHaveLength(1);
    expect(code(await svc.release(HR, appId))).toBe('ok');
    expect(code(await svc.release(HR, appId))).toBe('conflict');
    expect(await emails()).toHaveLength(1);
  });

  it.each(['offer_declined', 'withdrawn', 'hired', 'declined'])('makes no report for %s', async (to) => {
    await deliver(to);
    expect(await feedbackRows()).toHaveLength(0);
  });
});

describe('lapsed', () => {
  it.each([
    ['lapse_assessment', 'assessment'],
    ['lapse_viva_booking', 'viva_booking'],
  ])('%s is released at once and emailed once', async (event, step) => {
    await setStatus('lapsed');
    await deliver('lapsed', event);
    await deliver('lapsed', event);
    const [row] = await feedbackRows();
    expect(row).toMatchObject({ kind: 'lapsed', status: 'released', releasedBy: null });
    expect(row!.releasedAt).not.toBeNull();
    expect(row!.report).toMatchObject({ step });
    const sent = await emails();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ template: 'feedback_ready' });
    expect(sent[0]!.idempotency_key).toMatch(new RegExp(`^feedback_ready:${appId}:viva:lapsed:\\d+$`));
    expect((await svc.getForUser(CAND.id, appId)).ok).toBe(true);
  });

  it('holds a no-show notice for HR, then hides it once the application is reopened', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'record_no_show');
    expect(await emails()).toHaveLength(0);
    expect(code(await svc.getForUser(CAND.id, appId))).toBe('not_found');
    const drafts = await svc.listDrafts(HR);
    expect(drafts.ok && drafts.value.map((d) => d.applicationId)).toEqual([appId]);
    await setStatus('viva_invited');
    const after = await svc.listDrafts(HR);
    expect(after.ok && after.value).toEqual([]);
    expect(code(await svc.release(HR, appId))).toBe('conflict');
    expect(code(await svc.getForUser(CAND.id, appId))).toBe('not_found');
  });

  it('HR releases a no-show notice while it is still lapsed', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'record_no_show');
    expect(code(await svc.release(HR, appId))).toBe('ok');
    expect((await svc.getForUser(CAND.id, appId)).ok).toBe(true);
    await setStatus('viva_invited');
    expect(code(await svc.getForUser(CAND.id, appId))).toBe('not_found');
  });

  it('keeps both rows when a lapsed application is reopened and later not selected', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'lapse_viva_booking');
    await booking('completed', [rating(3, 3, 3, 3)]);
    await setStatus('not_selected');
    await deliver('not_selected', 'reject_candidate');
    expect((await feedbackRows()).map((r) => r.kind).sort()).toEqual(['lapsed', 'not_selected']);
    // The old notice is stale; the draft is not readable until HR releases it.
    expect(code(await svc.getForUser(CAND.id, appId))).toBe('not_found');
    expect(code(await svc.release(HR, appId))).toBe('ok');
    const read = await svc.getForUser(CAND.id, appId);
    expect(read.ok && read.value.kind).toBe('not_selected');
  });

  it('a booking lapse after a reopened no-show replaces the stale draft and is emailed anew', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'record_no_show');
    await setStatus('viva_invited');
    await setStatus('lapsed');
    await deliver('lapsed', 'lapse_viva_booking');
    await deliver('lapsed', 'lapse_viva_booking');
    const all = await feedbackRows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: 'released', releasedBy: null });
    expect(all[0]!.report).toMatchObject({ step: 'viva_booking' });
    expect(all[0]!.releasedAt).not.toBeNull();
    expect(await emails()).toHaveLength(1);
    const drafts = await svc.listDrafts(HR);
    expect(drafts.ok && drafts.value).toEqual([]);
    expect((await svc.getForUser(CAND.id, appId)).ok).toBe(true);
  });

  it('a second lapse after a released no-show gets a new notice and a new email', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'record_no_show');
    expect(code(await svc.release(HR, appId))).toBe('ok');
    await setStatus('viva_invited');
    await setStatus('lapsed');
    await deliver('lapsed', 'lapse_viva_booking');
    const [row] = await feedbackRows();
    expect(row!.report).toMatchObject({ step: 'viva_booking' });
    expect(await emails()).toHaveLength(2);
    expect(new Set((await emails()).map((e) => e.idempotency_key)).size).toBe(2);
  });

  it('redelivering a no-show after HR released it changes nothing', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'record_no_show');
    expect(code(await svc.release(HR, appId))).toBe('ok');
    await deliver('lapsed', 'record_no_show');
    const [row] = await feedbackRows();
    expect(row).toMatchObject({ status: 'released' });
    expect(await emails()).toHaveLength(1);
  });

  it('releases the draft that matches the current status, not an old no-show draft', async () => {
    await setStatus('lapsed');
    await deliver('lapsed', 'record_no_show');
    await booking('completed', [rating(3, 3, 3, 3)]);
    await setStatus('not_selected');
    await deliver('not_selected', 'reject_candidate');
    expect(code(await svc.release(HR, appId))).toBe('ok');
    const byKind = Object.fromEntries((await feedbackRows()).map((r) => [r.kind, r.status]));
    expect(byKind).toEqual({ not_selected: 'released', lapsed: 'draft' });
  });
});

describe('release', () => {
  beforeEach(async () => {
    await booking('completed', [rating(3, 3, 3, 3)]);
    await deliver('not_selected', 'reject_candidate');
  });

  it.each([
    ['hr_recruiter', HR],
    ['hr_admin', ADMIN],
  ])('%s releases: row, email and an audit entry without report text', async (_n, u) => {
    expect(code(await svc.release(u, appId))).toBe('ok');
    expect(await feedbackRows()).toMatchObject([{ status: 'released', releasedBy: u.id }]);
    expect(await emails()).toHaveLength(1);
    const audit = await rows(sql`SELECT data FROM trust.audit_log WHERE action = 'viva_feedback.released'`);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('Thank you');
  });

  it.each([
    ['panel', PANEL, 'forbidden'],
    ['sys_admin', SYS, 'forbidden'],
    ['candidate', CAND, 'forbidden'],
    ['no 2FA', user(U(5), 'hr_admin', false), 'forbidden'],
  ])('refuses %s and leaves the draft', async (_n, u, expected) => {
    expect(code(await svc.release(u, appId))).toBe(expected);
    expect((await feedbackRows())[0]!.status).toBe('draft');
    expect(await emails()).toHaveLength(0);
  });

  it('answers not_found for an unknown or malformed id', async () => {
    expect(code(await svc.release(HR, U(404)))).toBe('not_found');
    expect(code(await svc.release(HR, 'nope'))).toBe('not_found');
    expect((await feedbackRows())[0]!.status).toBe('draft');
  });

  it('lists drafts for HR only', async () => {
    const ok = await svc.listDrafts(HR);
    expect(ok.ok && ok.value[0]).toMatchObject({ applicationId: appId, jobTitle: 'Officer' });
    expect(code(await svc.listDrafts(PANEL))).toBe('forbidden');
    expect(code(await svc.listDrafts(SYS))).toBe('forbidden');
  });
});

describe('getForUser', () => {
  beforeEach(async () => {
    await booking('completed', [rating(3, 3, 3, 3)]);
    await deliver('not_selected', 'reject_candidate');
  });

  it('hides a draft from its owner and shows it after release', async () => {
    expect(code(await svc.getForUser(CAND.id, appId))).toBe('not_found');
    await svc.release(HR, appId);
    const r = await svc.getForUser(CAND.id, appId);
    expect(r.ok && r.value).toMatchObject({ kind: 'not_selected', createdAt: now });
  });

  it('hides a released report from another candidate', async () => {
    await svc.release(HR, appId);
    expect(code(await svc.getForUser(OTHER.id, appId))).toBe('not_found');
    expect(code(await svc.getForUser(CAND.id, U(404)))).toBe('not_found');
  });

  it('returns the newest released row', async () => {
    await svc.release(HR, appId);
    await t.db.execute(
      sql`INSERT INTO scheduling.viva_feedback (application_id, kind, status, report, released_at)
          VALUES (${appId}, 'lapsed', 'released', ${JSON.stringify({ kind: 'lapsed', language: 'en', step: 'assessment', notice: 'n' })}::jsonb, ${new Date(now.getTime() + 1000).toISOString()})`,
    );
    await setStatus('lapsed');
    const r = await svc.getForUser(CAND.id, appId);
    expect(r.ok && r.value.kind).toBe('lapsed');
  });
});
