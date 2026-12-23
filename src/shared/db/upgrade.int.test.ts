import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { count, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { usageCounters } from '@/modules/assistant/infrastructure/schema';
import { user } from '@/modules/identity/infrastructure/schema';
import { checkIns, documents, employees, offers } from '@/modules/onboarding/infrastructure/schema';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { auditLog } from '@/shared/audit/schema';
import { idempotencyKeys } from '@/shared/http/schema';
import { fixedClock, newId, SYSTEM } from '@/shared/kernel';
import { ADMIN, clock } from '../../../tests/helpers/assistant';
import { chatHarness, levelUser } from '../../../tests/helpers/chat';
import type { TestDb } from '../../../tests/helpers/db';
import { seedKnowledge, wipeKnowledge } from '../../../seed/knowledge';
import { seedPracticeBank } from '../../../seed/practice-bank';
import { createDb, createPool, withTx } from './client';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate';

const NEW_TAGS = [
  '0028_assistant_knowledge',
  '0029_assistant_chat',
  '0030_assistant_practice',
  '0031_fairness_analytics',
  '0032_offers_application_idx',
];
type Journal = { entries: { idx: number; when: number; tag: string }[] };
const journal = (): Journal =>
  JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8'));

/** A copy of the migrations folder with only the journal entries `keep` accepts; the repo's journal is untouched. */
function folderWith(keep: (e: Journal['entries'][number]) => boolean): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'niyog-mig-'));
  cpSync(MIGRATIONS_FOLDER, dir, { recursive: true });
  const j = journal();
  j.entries = j.entries.filter(keep);
  writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify(j));
  for (const f of readdirSync(dir))
    if (f.endsWith('.sql') && !j.entries.some((e) => f.startsWith(e.tag))) rmSync(path.join(dir, f));
  return dir;
}

async function applyFolder(url: string, folder: string) {
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: folder, migrationsSchema: 'platform' });
  } finally {
    await pool.end();
  }
}

type Raw = { container: StartedPostgreSqlContainer; migratorUrl: string; appUrl: string };
async function startRaw(): Promise<Raw> {
  const container = await new PostgreSqlContainer('pgvector/pgvector:pg17')
    .withDatabase('niyog')
    .withUsername('postgres')
    .withPassword('postgres')
    .start();
  const url = (u: string, pw: string) =>
    `postgres://${u}:${pw}@${container.getHost()}:${container.getPort()}/niyog`;
  const su = new Client({ connectionString: url('postgres', 'postgres') });
  await su.connect();
  await su.query(readFileSync(path.resolve('db/init/01-roles.sql'), 'utf8'));
  await su.end();
  return {
    container,
    migratorUrl: url('niyog_migrator', 'niyog_migrator_dev'),
    appUrl: url('niyog_app', 'niyog_app_dev'),
  };
}

const applied = async (db: ReturnType<typeof createDb>) =>
  (await db.execute(sql`SELECT count(*)::int AS n FROM platform.__drizzle_migrations`)).rows[0]!.n as number;
const tableExists = async (db: ReturnType<typeof createDb>, name: string) =>
  (await db.execute(sql`SELECT to_regclass(${name}) IS NOT NULL AS ok`)).rows[0]!.ok as boolean;

describe('Plan 6 and 7 migrations on an existing database', () => {
  let raw: Raw;
  let appPool: Pool;
  let migPool: Pool;
  let t: TestDb;
  const ids = { user: newId(), app: newId(), emp: newId(), job: newId() };

  beforeAll(async () => {
    raw = await startRaw();
    const folder = folderWith((e) => e.idx <= 27);
    try {
      await applyFolder(raw.migratorUrl, folder);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    migPool = createPool(raw.migratorUrl, 2);
    appPool = createPool(raw.appUrl, 5);
    const db = createDb(migPool);
    // Representative production-like rows in tables that exist before Plan 6.
    await withTx(db, async (tx) => {
      await tx.insert(user).values({ id: ids.user, email: 'old@shapla.test', name: 'Old', role: 'employee' });
      const [c] = await tx
        .insert(candidates)
        .values({
          userId: ids.user,
          fullName: 'Old Hand',
          phone: '01700000000',
          district: 'Dhaka',
          university: 'DU',
          preferredLocale: 'en',
        })
        .returning({ id: candidates.id });
      await tx.insert(applications).values({
        id: ids.app,
        candidateId: c!.id,
        jobPostingId: newId(),
        jobConfigVersionId: newId(),
        status: 'selected',
        educationLevel: 'bachelor',
        subject: 'x',
        passingYear: 2020,
        experienceYears: 1,
        consentVersion: 'v1',
        consentedAt: new Date(),
        submittedAt: new Date(),
        statusChangedAt: new Date(),
      });
      const [o] = await tx
        .insert(offers)
        .values({
          applicationId: ids.app,
          salary: 30000,
          joiningDate: '2027-01-15',
          location: 'Dhaka',
          reportingManagerName: 'K',
          reportingManagerEmail: 'k@example.test',
          draftedBy: newId(),
        })
        .returning({ id: offers.id });
      await tx.insert(employees).values({
        id: ids.emp,
        userId: ids.user,
        applicationId: ids.app,
        offerId: o!.id,
        positionTitle: 'Officer',
        accessLevel: 2,
        joiningDate: '2027-01-15',
        location: 'Dhaka',
        reportingManagerName: 'K',
        reportingManagerEmail: 'k@example.test',
      });
      await tx
        .insert(documents)
        .values({ employeeId: ids.emp, type: 'certificate', mime: 'application/pdf' });
      await tx.insert(checkIns).values({ employeeId: ids.emp, day: 7, dueAt: new Date() });
      await tx
        .insert(idempotencyKeys)
        .values({ userId: ids.user, key: 'k1', status: 200, body: '{}', createdAt: new Date() });
      await createAuditWriter(fixedClock('2026-12-01T00:00:00.000Z')).append(tx, {
        actor: SYSTEM,
        action: 'old.event',
        entityType: 'x',
        entityId: newId(),
        data: {},
      });
    });
    // 0031 rebuilds the unique index of active pauses, so an old database has one active and one lifted.
    await db.execute(sql`
      INSERT INTO trust.decline_pauses (job_posting_id, stage, reason, metric, lifted_at, lifted_by, lift_reason)
      VALUES (${ids.job}, 'screening', 'audit_agreement', '{"samples":20,"agreeing":16}', now(), ${newId()}, 'Checked the cases'),
             (${ids.job}, 'screening', 'audit_agreement', '{"samples":20,"agreeing":15}', NULL, NULL, NULL)`);
    expect(await applied(db)).toBe(28);
    expect(await tableExists(db, 'assistant.knowledge_documents')).toBe(false);
    t = {
      db: createDb(appPool),
      pool: appPool,
      appUrl: raw.appUrl,
      migratorUrl: raw.migratorUrl,
      superUrl: '',
      stop: async () => {},
    };
  }, 240_000);

  afterAll(async () => {
    await appPool?.end();
    await migPool?.end();
    await raw?.container.stop();
  });

  it('applies 0028..0032 on top of existing data, and a second run is a no-op', async () => {
    const mdb = createDb(migPool);
    await runMigrations(raw.migratorUrl);
    expect(await applied(mdb)).toBe(33);
    for (const tag of NEW_TAGS) expect(journal().entries.some((e) => e.tag === tag)).toBe(true);
    for (const n of [
      'knowledge_documents',
      'practice_questions',
      'practice_sessions',
      'usage_counters',
      'conversations',
    ])
      expect(await tableExists(mdb, `assistant.${n}`), n).toBe(true);
    expect((await mdb.execute(sql`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`)).rows).toHaveLength(
      1,
    );

    const before = (
      await mdb.execute(sql`SELECT max(id) AS i, max(created_at) AS c FROM platform.__drizzle_migrations`)
    ).rows[0];
    await runMigrations(raw.migratorUrl);
    expect(await applied(mdb)).toBe(33);
    expect(
      (await mdb.execute(sql`SELECT max(id) AS i, max(created_at) AS c FROM platform.__drizzle_migrations`))
        .rows[0],
    ).toEqual(before);
  }, 120_000);

  it('keeps the earlier rows intact', async () => {
    const db = t.db;
    const n = async (table: PgTable) => (await db.select({ n: count() }).from(table))[0]!.n;
    for (const table of [
      user,
      candidates,
      applications,
      offers,
      employees,
      documents,
      checkIns,
      idempotencyKeys,
      auditLog,
    ])
      expect(await n(table)).toBe(1);
  });

  it('keeps existing pauses, and allows one active pause per cause', async () => {
    const pause = (reason: string) =>
      t.db.execute(sql`
        INSERT INTO trust.decline_pauses (job_posting_id, stage, reason, metric)
        VALUES (${ids.job}, 'screening', ${reason}, '{}')`);
    const kept = await t.db.execute(sql`
      SELECT metric->>'agreeing' AS agreeing, lifted_at IS NULL AS active FROM trust.decline_pauses ORDER BY 1`);
    expect(kept.rows).toEqual([
      { agreeing: '15', active: true },
      { agreeing: '16', active: false },
    ]);
    await expect(pause('audit_agreement')).rejects.toMatchObject({ cause: { code: '23505' } });
    await expect(pause('adverse_impact')).resolves.toBeDefined(); // refused before 0031
  });

  it('the app role uses the new tables but cannot change the audit log', async () => {
    await expect(
      t.db
        .insert(usageCounters)
        .values({ scope: 'user', key: 'probe', day: '2026-12-21', kind: 'chat', n: 1 }),
    ).resolves.toBeDefined();
    await expect(t.db.execute(sql`UPDATE trust.audit_log SET action = 'x'`)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    await expect(t.db.execute(sql`DELETE FROM trust.audit_log`)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    await expect(t.db.execute(sql`CREATE TABLE assistant.x(id int)`)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });

  it('reseeds knowledge and the practice bank twice, and chat and practice work on the upgraded database', async () => {
    const mdb = createDb(migPool);
    const audit = createAuditWriter(clock);
    const countOf = async (table: string) =>
      Number(
        (await mdb.execute(sql`SELECT count(*)::int AS n FROM assistant.${sql.identifier(table)}`)).rows[0]!
          .n,
      );
    // The seed runs as the migrator (it deletes), exactly like pnpm seed.
    const sizes: number[][] = [];
    for (let i = 0; i < 2; i++) {
      await wipeKnowledge(mdb);
      await seedKnowledge({ db: mdb, clock, audit, adminId: ADMIN.id });
      await seedPracticeBank(mdb);
      sizes.push([await countOf('knowledge_documents'), await countOf('practice_questions')]);
    }
    expect(sizes[0]![0]).toBeGreaterThan(0);
    expect(sizes[0]![1]).toBeGreaterThan(0);
    expect(sizes[1]).toEqual(sizes[0]);
    // seedKnowledge's pass over an already seeded DB, without the wipe, must not break either.
    await seedPracticeBank(mdb);
    expect(await countOf('practice_questions')).toBe(sizes[0]![1]);

    const h = chatHarness(t);
    const r = await h.ask(
      levelUser(7, 'candidate', 1),
      'How to apply: choose an open job on the careers page',
    );
    expect(r.ok && r.value.sources.length).toBeGreaterThan(0);
    const p = await h.a.practice.start(
      { id: newId(), role: 'candidate' },
      { family: 'field-counsellor', lang: 'en' },
    );
    expect(p).toMatchObject({ ok: true, value: { status: 'started' } });
  }, 180_000);
});

describe('migration order risk (informational)', () => {
  it('drizzle silently skips 0029 when 0030 is already applied (why PR order matters)', async () => {
    const raw = await startRaw();
    try {
      const without29 = folderWith((e) => e.tag !== NEW_TAGS[1]);
      let firstError: unknown = null;
      try {
        await applyFolder(raw.migratorUrl, without29);
      } catch (e) {
        firstError = e;
      }
      rmSync(without29, { recursive: true, force: true });
      const full = new Pool({ connectionString: raw.migratorUrl, max: 1 });
      const db = drizzle({ client: full });
      const before = (await db.execute(sql`SELECT count(*)::int AS n FROM platform.__drizzle_migrations`))
        .rows[0]!.n as number;
      await runMigrations(raw.migratorUrl);
      const after = (await db.execute(sql`SELECT count(*)::int AS n FROM platform.__drizzle_migrations`))
        .rows[0]!.n as number;
      const chat = (await db.execute(sql`SELECT to_regclass('assistant.conversations') IS NOT NULL AS ok`))
        .rows[0]!.ok;
      await full.end();
      // Documents drizzle's rule (it only applies entries newer than the last applied one): 0029 is skipped for good.
      expect({ firstError, chat, grew: after - before }).toEqual({ firstError: null, chat: false, grew: 0 });
    } finally {
      await raw.container.stop();
    }
  }, 240_000);
});
