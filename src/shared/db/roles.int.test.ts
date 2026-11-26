import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { MODULE_SCHEMAS } from './schemas';

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());

async function asUser(url: string, sql: string) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

describe('database roles and schemas', () => {
  it('app role cannot create tables', async () => {
    await expect(asUser(t.appUrl, 'CREATE TABLE platform.x(id int)')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('all module schemas exist after migration', async () => {
    const r = await asUser(t.appUrl, 'SELECT schema_name FROM information_schema.schemata');
    const names = r.rows.map((x: { schema_name: string }) => x.schema_name);
    for (const s of MODULE_SCHEMAS) expect(names).toContain(s);
    expect(MODULE_SCHEMAS).toHaveLength(12);
  });

  it('app role can read and write tables the migrator creates later', async () => {
    await asUser(t.migratorUrl, 'CREATE TABLE platform.probe(id serial primary key, v text)');
    await asUser(t.appUrl, "INSERT INTO platform.probe(v) VALUES ('ok')");
    const r = await asUser(t.appUrl, 'SELECT v FROM platform.probe');
    expect(r.rows[0].v).toBe('ok');
  });

  it('extensions vector, citext and pgcrypto are installed', async () => {
    const r = await asUser(t.appUrl, 'SELECT extname FROM pg_extension');
    const names = r.rows.map((x: { extname: string }) => x.extname);
    expect(names).toEqual(expect.arrayContaining(['vector', 'citext', 'pgcrypto']));
  });

  it('app pool has a 5 s statement timeout', async () => {
    const r = await t.pool.query('SHOW statement_timeout');
    expect(r.rows[0].statement_timeout).toBe('5s');
  });
});
