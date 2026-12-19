import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { user } from '@/modules/identity/infrastructure/schema';
import { jobPostings } from '@/modules/jobs/infrastructure/schema';
import { candidates, applications } from '@/modules/pipeline/infrastructure/schema';
import { screenings } from '@/modules/evaluation';
import { verifyChain } from '@/shared/audit';
import { createDb, createPool } from '@/shared/db/client';
import { startTestDb, type TestDb } from '../tests/helpers/db';
import { runSeed } from './index';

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

  it('refuses when APP_ENV=staging', async () => {
    await expect(runSeed({ ...opts(), appEnv: 'staging' })).rejects.toThrow(/refus/i);
  });
});
