import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';

let t: TestDb;
let app: Client;

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code;
  }
};

beforeAll(async () => {
  t = await startTestDb();
  app = new Client({ connectionString: t.appUrl });
  await app.connect();
});
afterAll(async () => {
  await app?.end();
  await t?.stop();
});

describe('assistant schema', () => {
  it('has its tables and the pg_trgm extension, created by the migrator', async () => {
    const tables = await app.query<{ t: string }>(
      `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'assistant' ORDER BY 1`,
    );
    expect(tables.rows.map((r) => r.t)).toEqual([
      'chunks',
      'conversations',
      'knowledge_documents',
      'messages',
      'practice_answers',
      'practice_questions',
      'practice_sessions',
      'usage_counters',
    ]);
    const ext = await app.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
    expect(ext.rowCount).toBe(1);
  });

  it('indexes chunks by level, by tsv (GIN) and by content (GIN trigram)', async () => {
    const r = await app.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'assistant' AND tablename = 'chunks'`,
    );
    const defs = r.rows.map((x) => x.indexdef);
    expect(defs.some((d) => /USING btree \(min_access_level\)/.test(d))).toBe(true);
    expect(defs.some((d) => /USING gin \(tsv\)/.test(d))).toBe(true);
    expect(defs.some((d) => /USING gin \(content gin_trgm_ops\)/.test(d))).toBe(true);
  });

  it('refuses a level outside 0 to 5 on documents and chunks (23514)', async () => {
    const doc = (level: number) =>
      app.query(
        `INSERT INTO assistant.knowledge_documents (title, lang, body, min_access_level)
         VALUES ('t', 'en', 'b', $1)`,
        [level],
      );
    expect(await code(doc(-1))).toBe('23514');
    expect(await code(doc(6))).toBe('23514');
    expect(await code(doc(0))).toBe('ok');
    expect(await code(doc(5))).toBe('ok');
    const id = (await app.query<{ id: string }>(`SELECT id FROM assistant.knowledge_documents LIMIT 1`))
      .rows[0]!.id;
    const chunk = (level: number) =>
      app.query(
        `INSERT INTO assistant.chunks (document_id, document_version, min_access_level, lang, content)
         VALUES ($1, 1, $2, 'en', 'hello world')`,
        [id, level],
      );
    expect(await code(chunk(6))).toBe('23514');
    expect(await code(chunk(3))).toBe('ok');
  });

  it('lets the app role write, fills tsv, cascades chunks and counts per key', async () => {
    const id = (await app.query<{ id: string }>(`SELECT id FROM assistant.knowledge_documents LIMIT 1`))
      .rows[0]!.id;
    const hit = await app.query(
      `SELECT 1 FROM assistant.chunks WHERE tsv @@ websearch_to_tsquery('simple', 'hello')`,
    );
    expect(hit.rowCount).toBe(1);
    await app.query(`DELETE FROM assistant.knowledge_documents WHERE id = $1`, [id]);
    const left = await app.query(`SELECT 1 FROM assistant.chunks WHERE document_id = $1`, [id]);
    expect(left.rowCount).toBe(0);
    const bump = () =>
      app.query(
        `INSERT INTO assistant.usage_counters (scope, key, day, kind, n) VALUES ('user', 'u1', '2026-12-21', 'chat', 1)
         ON CONFLICT (scope, key, day, kind) DO UPDATE SET n = assistant.usage_counters.n + 1 RETURNING n`,
      );
    await bump();
    expect((await bump()).rows[0].n).toBe(2);
    expect(
      await code(
        app.query(
          `INSERT INTO assistant.usage_counters (scope, key, day, kind) VALUES ('team', 'k', '2026-12-21', 'chat')`,
        ),
      ),
    ).toBe('23514');
  });
  it('lets the app role write conversations and messages, cascades, and refuses a bad mode or role', async () => {
    const u = '00000000-0000-4000-8000-000000000042';
    const conv = (mode: string) =>
      app.query(`INSERT INTO assistant.conversations (user_id, mode) VALUES ($1, $2) RETURNING id`, [
        u,
        mode,
      ]);
    expect(await code(conv('public'))).toBe('23514');
    const id = (await conv('candidate')).rows[0].id as string;
    const msg = (role: string) =>
      app.query(`INSERT INTO assistant.messages (conversation_id, role, content) VALUES ($1, $2, 'hi')`, [
        id,
        role,
      ]);
    expect(await code(msg('system'))).toBe('23514');
    expect(await code(msg('user'))).toBe('ok');
    await app.query(`DELETE FROM assistant.conversations WHERE id = $1`, [id]);
    expect(
      (await app.query(`SELECT 1 FROM assistant.messages WHERE conversation_id = $1`, [id])).rowCount,
    ).toBe(0);
  });
});
