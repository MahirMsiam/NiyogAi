import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applications } from '@/modules/pipeline/infrastructure/schema';
import { bookings, panelScores, vivaFeedback, vivaSlots } from '@/modules/scheduling/infrastructure/schema';
import { createDb, createPool } from '@/shared/db/client';
import { startTestDb, type TestDb } from '../tests/helpers/db';
import { runSeed } from './index';

let t: TestDb;
let migrator: ReturnType<typeof createPool>;
const opts = () => ({
  db: createDb(migrator),
  appEnv: 'test',
  candidates: 90,
  seed: 42,
  now: new Date('2026-11-27T10:00:00.000Z'),
  dataEncryptionKey: Buffer.alloc(32, 7).toString('base64'),
});

beforeAll(async () => {
  t = await startTestDb();
  migrator = createPool(t.migratorUrl, 2);
}, 120_000);
afterAll(async () => {
  await migrator?.end();
  await t?.stop();
});

async function state() {
  const slots = await t.db.select().from(vivaSlots);
  const active = await t.db.select().from(bookings).where(eq(bookings.status, 'active'));
  const scheduled = await t.db.select().from(applications).where(eq(applications.status, 'viva_scheduled'));
  const invited = await t.db.select().from(applications).where(eq(applications.status, 'viva_invited'));
  const sheets = await t.db.select().from(panelScores);
  return { slots, active, scheduled, invited, sheets };
}

describe('viva seed', () => {
  it('holds the four FBK-05 reports and none of them leaks a number, comment or name', async () => {
    await runSeed(opts());
    const rows = await t.db.select().from(vivaFeedback);
    const shape = rows.map((r) => `${r.kind}:${r.status}:${r.report.kind === 'lapsed' ? r.report.step : ''}`);
    expect(shape.sort()).toEqual([
      'lapsed:draft:viva_attendance',
      'lapsed:released:assessment',
      'not_selected:draft:',
      'not_selected:released:',
    ]);
    expect(new Set(rows.map((r) => r.applicationId)).size).toBe(4);
    const text = JSON.stringify(rows.map((r) => r.report));
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(/Seeded sheet|panel1|panel2|@shapla/i);
  });

  it('opens non-overlapping slots, invites some candidates and books one with a sheet', async () => {
    await runSeed(opts());
    const s = await state();
    expect(s.slots.length).toBeGreaterThan(0);
    const sorted = [...s.slots].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i]!.startsAt.getTime()).toBeGreaterThanOrEqual(sorted[i - 1]!.endsAt.getTime());
    expect(s.invited.length).toBeGreaterThanOrEqual(2);
    expect(s.scheduled).toHaveLength(1);
    expect(s.active).toHaveLength(1);
    expect(s.active[0]!.applicationId).toBe(s.scheduled[0]!.id);
    // One for the booked viva, two members each for the two not_selected reports.
    expect(s.sheets).toHaveLength(5);
    const audit = await t.db.execute(
      sql`SELECT action FROM trust.audit_log WHERE action IN ('viva.slot_created','viva.booked','viva.score_submitted')`,
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(s.slots.length + 2);
  });

  it('is safe to run twice: same shape, no duplicates', async () => {
    const before = await state();
    await runSeed(opts());
    const after = await state();
    for (const k of ['slots', 'active', 'scheduled', 'invited', 'sheets'] as const)
      expect(after[k].length, k).toBe(before[k].length);
  });
});
