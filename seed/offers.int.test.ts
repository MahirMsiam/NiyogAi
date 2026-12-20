import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createPool } from '@/shared/db/client';
import { startTestDb, type TestDb } from '../tests/helpers/db';
import { runSeed } from './index';
import { seedOffers } from './offers';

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

const rows = async (q: ReturnType<typeof sql>) => (await t.db.execute(q)).rows;
const counts = async () => ({
  offers: (await rows(sql`SELECT 1 FROM onboarding.offers`)).length,
  employees: (await rows(sql`SELECT 1 FROM onboarding.employees`)).length,
  selected: (await rows(sql`SELECT 1 FROM pipeline.applications WHERE status = 'selected'`)).length,
  offered: (await rows(sql`SELECT 1 FROM pipeline.applications WHERE status = 'offered'`)).length,
  hired: (await rows(sql`SELECT 1 FROM pipeline.applications WHERE status = 'hired'`)).length,
});

describe('offers seed', () => {
  // Runs first, on an empty database: fewer than three waiting applications must be a no-op, not a throw.
  it('skips the examples on a small seed instead of throwing', async () => {
    await expect(
      seedOffers(createDb(migrator), [], new Date('2026-11-27T10:00:00.000Z'), opts().dataEncryptionKey),
    ).resolves.toBeUndefined();
    expect((await counts()).offers).toBe(0);
  });

  it('leaves one selected, one offered and one hired application', async () => {
    await runSeed(opts());
    expect(await counts()).toEqual({ offers: 2, employees: 1, selected: 1, offered: 1, hired: 1 });

    const offered = await rows(sql`
      SELECT o.status, o.approved_by, o.drafted_by FROM onboarding.offers o
      JOIN pipeline.applications a ON a.id = o.application_id WHERE a.status = 'offered'`);
    expect(offered).toHaveLength(1);
    expect(offered[0]!.status).toBe('approved');
    expect(offered[0]!.approved_by).not.toBe(offered[0]!.drafted_by);

    const hired = await rows(sql`
      SELECT e.access_level, p.access_level AS expected FROM onboarding.employees e
      JOIN pipeline.applications a ON a.id = e.application_id
      JOIN jobs.job_postings j ON j.id = a.job_posting_id
      JOIN jobs.positions p ON p.id = j.position_id WHERE a.status = 'hired'`);
    expect(hired).toHaveLength(1);
    expect(hired[0]!.access_level).toBe(hired[0]!.expected);

    const audit = await rows(sql`
      SELECT o.id FROM onboarding.offers o WHERE NOT EXISTS (
        SELECT 1 FROM trust.audit_log l WHERE l.entity_id = o.id::text AND l.action LIKE 'offer.%')`);
    expect(audit).toHaveLength(0);
  });

  it('gives the hired employee one document in each state, the role of an employee, and no plaintext NID', async () => {
    await runSeed(opts());
    const docs = await rows(
      sql`SELECT type, slot, status, outcome, nid_last4, nid_number_enc FROM onboarding.documents ORDER BY type, slot`,
    );
    expect(docs.map((d) => [d.type, d.slot, d.status])).toEqual([
      ['certificate', 1, 'needs_review'],
      ['certificate', 2, 'pending'],
      ['nid', 1, 'verified'],
    ]);
    expect(docs[0]!.outcome).toBe('mismatch');
    expect(docs[2]!.nid_last4).toBe('1098');
    expect(JSON.stringify(docs)).not.toContain('1987654321098');
    expect(
      await rows(
        sql`SELECT 1 FROM identity."user" u JOIN onboarding.employees e ON e.user_id = u.id WHERE u.role = 'employee'`,
      ),
    ).toHaveLength(1);
  });

  it('gives the hired employee a check-in in each state, with no answers outside the answered one', async () => {
    await runSeed(opts());
    const cis = await rows(
      sql`SELECT day, status, band, answers IS NOT NULL AS has_answers FROM onboarding.check_ins ORDER BY day`,
    );
    expect(cis).toEqual([
      { day: 7, status: 'open', band: null, has_answers: false },
      { day: 30, status: 'open', band: null, has_answers: false },
      { day: 60, status: 'answered', band: 'medium', has_answers: true },
      { day: 90, status: 'missed', band: null, has_answers: false },
    ]);
  });

  it('is safe to run twice: same shape, no duplicates', async () => {
    await runSeed(opts());
    expect(await counts()).toEqual({ offers: 2, employees: 1, selected: 1, offered: 1, hired: 1 });
  });
});
