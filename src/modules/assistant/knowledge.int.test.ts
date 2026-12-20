import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditWriter } from '@/shared/audit';
import { createAuditWriter } from '@/shared/audit';
import type { Result } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { ADMIN, buildAssistant, clock, resetKnowledge } from '../../../tests/helpers/assistant';
import { CAND, EMP, HR, PANEL, SYS, U } from '../../../tests/helpers/onboarding';

let t: TestDb;
let a: ReturnType<typeof buildAssistant>;
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const draft = { title: 'Leave policy', lang: 'en' as const, body: 'Para one.\n\nPara two.', level: 2 };
const rows = async (q: ReturnType<typeof sql>) => (await t.db.execute(q)).rows;
const chunkCount = async (id: string) =>
  Number((await rows(sql`SELECT count(*)::int AS n FROM assistant.chunks WHERE document_id = ${id}`))[0]!.n);
const doc = async (id: string) =>
  (await rows(sql`SELECT * FROM assistant.knowledge_documents WHERE id = ${id}`))[0]!;
async function created() {
  const r = await a.knowledge.create(ADMIN, draft);
  if (!r.ok) throw r.error;
  return r.value.id;
}

beforeAll(async () => {
  t = await startTestDb();
  a = buildAssistant(t);
}, 180_000);
afterAll(async () => {
  await t?.stop();
});
beforeEach(async () => {
  await resetKnowledge(t);
});

describe('who may manage the knowledge base', () => {
  it('only a hr_admin with a verified second factor passes; everyone else is refused on every call', async () => {
    const id = await created();
    const noMfa = { ...ADMIN, mfaVerified: false };
    for (const user of [HR, PANEL, SYS, CAND, EMP, noMfa]) {
      expect(code(await a.knowledge.list(user))).toBe('forbidden');
      expect(code(await a.knowledge.create(user, draft))).toBe('forbidden');
      expect(code(await a.knowledge.edit(user, id, { title: 'x' }))).toBe('forbidden');
      expect(code(await a.knowledge.publish(user, id))).toBe('forbidden');
      expect(code(await a.knowledge.unpublish(user, id))).toBe('forbidden');
    }
    expect(await a.knowledge.list(ADMIN)).toMatchObject({ ok: true });
    expect(await a.knowledge.list(noMfa)).toMatchObject({
      ok: false,
      error: { details: { reason: 'mfa_required' } },
    });
  });
  it('rejects unknown keys, bad levels and a missing document', async () => {
    expect(code(await a.knowledge.create(ADMIN, { ...draft, level: 6 }))).toBe('validation_failed');
    expect(code(await a.knowledge.create(ADMIN, { ...draft, status: 'published' }))).toBe(
      'validation_failed',
    );
    expect(code(await a.knowledge.create(ADMIN, { ...draft, body: 'x'.repeat(20_001) }))).toBe(
      'validation_failed',
    );
    const id = await created();
    expect(code(await a.knowledge.edit(ADMIN, id, {}))).toBe('validation_failed');
    expect(code(await a.knowledge.edit(ADMIN, U(999), { title: 'x' }))).toBe('not_found');
    expect(code(await a.knowledge.publish(ADMIN, 'not-a-uuid'))).toBe('not_found');
  });
});

describe('lifecycle', () => {
  it('create makes a draft with no chunks; publish writes chunks at the document level; unpublish removes them', async () => {
    const id = await created();
    expect(await doc(id)).toMatchObject({ status: 'draft' });
    expect(await chunkCount(id)).toBe(0);
    expect(code(await a.knowledge.publish(ADMIN, id))).toBe('ok');
    expect(await doc(id)).toMatchObject({ status: 'published', published_by: ADMIN.id });
    expect(await chunkCount(id)).toBe(2);
    expect(await rows(sql`SELECT DISTINCT min_access_level, document_version FROM assistant.chunks`)).toEqual(
      [{ min_access_level: 2, document_version: 1 }],
    );
    expect(code(await a.knowledge.unpublish(ADMIN, id))).toBe('ok');
    expect(await doc(id)).toMatchObject({ status: 'draft' });
    expect(await chunkCount(id)).toBe(0);
  });
  it('editing title, body or level of a published document makes it a draft and removes its chunks', async () => {
    for (const patch of [{ title: 'New' }, { body: 'New body' }, { level: 4 }]) {
      const id = await created();
      await a.knowledge.publish(ADMIN, id);
      expect(await chunkCount(id)).toBe(2);
      const r = await a.knowledge.edit(ADMIN, id, patch);
      expect(r).toMatchObject({ ok: true, value: { status: 'draft', version: 2 } });
      expect(await chunkCount(id)).toBe(0);
    }
  });
  it('publish after an edit writes the new text at the new level and version', async () => {
    const id = await created();
    await a.knowledge.publish(ADMIN, id);
    await a.knowledge.edit(ADMIN, id, { body: 'Only one paragraph', level: 5 });
    await a.knowledge.publish(ADMIN, id);
    expect(await rows(sql`SELECT content, min_access_level, document_version FROM assistant.chunks`)).toEqual(
      [{ content: 'Only one paragraph', min_access_level: 5, document_version: 2 }],
    );
  });
  it('two simultaneous publishes leave exactly one consistent chunk set', async () => {
    const id = await created();
    const rs = await Promise.all([a.knowledge.publish(ADMIN, id), a.knowledge.publish(ADMIN, id)]);
    expect(rs.map(code)).toEqual(['ok', 'ok']);
    expect(await chunkCount(id)).toBe(2);
  });
  it('a publish and an edit racing never leave chunks on a draft', async () => {
    const id = await created();
    await Promise.all([a.knowledge.publish(ADMIN, id), a.knowledge.edit(ADMIN, id, { body: 'Changed' })]);
    const d = await doc(id);
    if (d.status === 'draft') expect(await chunkCount(id)).toBe(0);
    else expect(await chunkCount(id)).toBeGreaterThan(0);
    expect(
      await rows(
        sql`SELECT 1 FROM assistant.chunks c JOIN assistant.knowledge_documents d ON d.id = c.document_id WHERE c.document_version <> d.version`,
      ),
    ).toEqual([]);
  });
});

describe('atomicity and audit', () => {
  it('a failure after the chunks are written leaves neither the chunks nor the status change', async () => {
    const real = createAuditWriter(clock);
    let fail = false;
    const flaky: AuditWriter = {
      append: (tx, e) => (fail ? Promise.reject(new Error('audit down')) : real.append(tx, e)),
    };
    const b = buildAssistant(t, { audit: flaky });
    const r = await b.knowledge.create(ADMIN, draft);
    const id = r.ok ? r.value.id : '';
    fail = true;
    await expect(b.knowledge.publish(ADMIN, id)).rejects.toThrow('audit down');
    expect(await doc(id)).toMatchObject({ status: 'draft' });
    expect(await chunkCount(id)).toBe(0);
    fail = false;
    await b.knowledge.publish(ADMIN, id);
    fail = true;
    await expect(b.knowledge.edit(ADMIN, id, { title: 'x' })).rejects.toThrow('audit down');
    expect(await doc(id)).toMatchObject({ status: 'published', title: 'Leave policy' });
    expect(await chunkCount(id)).toBe(2);
  });
  it('audit rows hold ids and levels only, never the title or body', async () => {
    const id = await created();
    await a.knowledge.publish(ADMIN, id);
    await a.knowledge.edit(ADMIN, id, { level: 3 });
    await a.knowledge.unpublish(ADMIN, id);
    const log = await rows(
      sql`SELECT action, data FROM trust.audit_log WHERE entity_type = 'knowledge_document' AND entity_id = ${id} ORDER BY seq`,
    );
    expect(log.map((l) => l.action)).toEqual([
      'knowledge.created',
      'knowledge.published',
      'knowledge.edited',
      'knowledge.unpublished',
    ]);
    const text = JSON.stringify(log);
    expect(text).not.toContain('Leave policy');
    expect(text).not.toContain('Para one');
    expect(log[0]!.data).toEqual({ documentId: id, level: 2 });
  });
});
