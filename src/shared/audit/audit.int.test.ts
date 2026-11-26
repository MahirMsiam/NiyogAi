import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { fixedClock } from '@/shared/kernel';
import { withTx } from '@/shared/db/client';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createAuditWriter, verifyChain } from './index';

let t: TestDb;
const audit = createAuditWriter(fixedClock('2026-11-27T10:00:00.000Z'));
const entry = (i: number) => ({
  actor: { type: 'system' as const, id: null },
  action: 'test.event',
  entityType: 'thing',
  entityId: `t-${i}`,
  data: { i },
});

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query('TRUNCATE trust.audit_log');
  await c.end();
});

async function asUser(url: string, q: string) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await c.query(q);
  } finally {
    await c.end();
  }
}

describe('audit log', () => {
  it('appends link to the previous hash', async () => {
    const a = await withTx(t.db, (tx) => audit.append(tx, entry(1)));
    const b = await withTx(t.db, (tx) => audit.append(tx, entry(2)));
    expect(a.seq).toBe(1n);
    expect(b.seq).toBe(2n);
    const rows = await t.db.execute(sql`SELECT prev_hash FROM trust.audit_log WHERE seq = 2`);
    expect(rows.rows[0]!.prev_hash).toBe(a.hash);
  });

  it('first entry links to the genesis hash', async () => {
    await withTx(t.db, (tx) => audit.append(tx, entry(1)));
    const rows = await t.db.execute(sql`SELECT prev_hash FROM trust.audit_log WHERE seq = 1`);
    expect(rows.rows[0]!.prev_hash).toBe('0'.repeat(64));
  });

  it('verify reports intact for 50 entries', async () => {
    for (let i = 0; i < 50; i++) await withTx(t.db, (tx) => audit.append(tx, entry(i)));
    const r = await verifyChain(t.db);
    expect(r).toMatchObject({ intact: true, count: 50, lastSeq: 50n });
  });

  it('a rolled-back append leaves no entry and no gap', async () => {
    await withTx(t.db, (tx) => audit.append(tx, entry(1)));
    await expect(
      withTx(t.db, async (tx) => {
        await audit.append(tx, entry(2));
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    const next = await withTx(t.db, (tx) => audit.append(tx, entry(3)));
    expect(next.seq).toBe(2n);
    expect(await verifyChain(t.db)).toMatchObject({ intact: true, count: 2 });
  });

  it('app role cannot update or delete', async () => {
    await withTx(t.db, (tx) => audit.append(tx, entry(1)));
    await expect(asUser(t.appUrl, `UPDATE trust.audit_log SET action = 'x'`)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(asUser(t.appUrl, 'DELETE FROM trust.audit_log')).rejects.toMatchObject({ code: '42501' });
  });

  it('trigger blocks UPDATE and DELETE even for the owner', async () => {
    await withTx(t.db, (tx) => audit.append(tx, entry(1)));
    await expect(asUser(t.migratorUrl, `UPDATE trust.audit_log SET action = 'x'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(asUser(t.migratorUrl, 'DELETE FROM trust.audit_log')).rejects.toThrow(/append-only/);
  });

  it('verify detects owner tampering (INT-AUDIT-TAMPER-01)', async () => {
    for (let i = 0; i < 15; i++) await withTx(t.db, (tx) => audit.append(tx, entry(i)));
    await asUser(
      t.migratorUrl,
      `ALTER TABLE trust.audit_log DISABLE TRIGGER audit_log_append_only;
       UPDATE trust.audit_log SET data = '{"x":1}' WHERE seq = 10;
       ALTER TABLE trust.audit_log ENABLE TRIGGER audit_log_append_only;`,
    );
    expect(await verifyChain(t.db)).toEqual({ intact: false, firstBadSeq: 10n });
  });

  it('verify detects a deleted entry', async () => {
    for (let i = 0; i < 5; i++) await withTx(t.db, (tx) => audit.append(tx, entry(i)));
    await asUser(
      t.migratorUrl,
      `ALTER TABLE trust.audit_log DISABLE TRIGGER audit_log_append_only;
       DELETE FROM trust.audit_log WHERE seq = 3;
       ALTER TABLE trust.audit_log ENABLE TRIGGER audit_log_append_only;`,
    );
    expect(await verifyChain(t.db)).toEqual({ intact: false, firstBadSeq: 4n });
  });

  it('concurrent appends stay linear', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => withTx(t.db, (tx) => audit.append(tx, entry(i)))));
    expect(await verifyChain(t.db)).toMatchObject({ intact: true, count: 20 });
  });
});
