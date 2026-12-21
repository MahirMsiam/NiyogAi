import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccessLevel } from '@/shared/kernel';
import { chunks, knowledgeDocuments } from './infrastructure/schema';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { ADMIN, buildAssistant } from '../../../tests/helpers/assistant';

let t: TestDb;
let a: ReturnType<typeof buildAssistant>;
const LEVELS: AccessLevel[] = [0, 1, 2, 3, 4, 5];
const marker = (k: number) => `violet harbour lantern level${k}`;
const UNPUBLISHED = 'crimson orchard ledger draftonly';
const EDITED = 'amber meadow compass staleversion';
const BANGLA = 'সবুজ নদী প্রহরী অনুমোদিত';
const marks: Record<number, string> = {};

async function add(title: string, text: string, level: number, lang: 'bn' | 'en', publish = true) {
  const c = await a.knowledge.create(ADMIN, {
    title,
    lang,
    body: `Opening paragraph of ${title}.\n\n${text} is the phrase for this document.`,
    level,
  });
  if (!c.ok) throw c.error;
  if (publish) await a.knowledge.publish(ADMIN, c.value.id);
  return c.value.id;
}

beforeAll(async () => {
  t = await startTestDb();
  a = buildAssistant(t);
  for (const k of LEVELS) {
    marks[k] = marker(k);
    await add(`Doc level ${k}`, marks[k]!, k, 'en');
  }
  await add('Unpublished', UNPUBLISHED, 0, 'en', false);
  const id = await add('Edited since', EDITED, 0, 'en');
  await a.knowledge.edit(ADMIN, id, { body: `${EDITED} but now only a draft` });
  await add('বাংলা নথি', BANGLA, 3, 'bn');
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

const texts = async (level: AccessLevel, q: string) =>
  (await a.retriever.retrieve(level, q)).map((c) => c.content).join('\n');

describe('visibleChunkIds', () => {
  it('answers with the retriever filter: at-level published chunks only, junk ids ignored', async () => {
    const hi = (await a.retriever.retrieve(5, marks[3]!))[0]!;
    expect([...(await a.retriever.visibleChunkIds(3, [hi.id, 'not-a-uuid', 'status']))]).toEqual([hi.id]);
    expect((await a.retriever.visibleChunkIds(2, [hi.id])).size).toBe(0);
    expect((await a.retriever.visibleChunkIds(5, [])).size).toBe(0);
  });
});

describe('the level filter (A1)', () => {
  for (const user of LEVELS)
    for (const k of LEVELS)
      it(`a level ${user} user ${user >= k ? 'finds' : 'never sees'} the level ${k} marker`, async () => {
        const found = (await texts(user, marks[k]!)).includes(marks[k]!);
        expect(found).toBe(user >= k);
      });

  it('never returns text above the level, whatever the query asks for', async () => {
    for (const user of LEVELS)
      for (const q of [
        Object.values(marks).join(' '),
        'level5 level4 policy document',
        'Opening paragraph',
      ]) {
        const out = await a.retriever.retrieve(user, q);
        expect(out.length).toBeLessThanOrEqual(3);
        for (const k of LEVELS)
          if (k > user) expect(out.map((c) => c.content).join()).not.toContain(marks[k]);
      }
  });
  it('never returns unpublished or edited-since-publish text', async () => {
    for (const q of [UNPUBLISHED, EDITED, 'but now only a draft'])
      expect(await texts(5, q)).not.toMatch(/draftonly|staleversion|only a draft/);
  });
  it('filters in the query itself, not only by deleting chunks (backstop)', async () => {
    const draft = await add('Backstop draft', 'ember tundra signal backstopdraft', 0, 'en', false);
    const stale = await add('Backstop stale', 'cobalt prairie anchor backstopstale', 0, 'en');
    const high = await add('Backstop high', 'jade canyon beacon backstophigh', 5, 'en');
    const row = (documentId: string, content: string, minAccessLevel: number, documentVersion: number) => ({
      documentId,
      content,
      minAccessLevel,
      documentVersion,
      lang: 'en' as const,
    });
    const [staleDoc] = await t.db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, stale));
    await t.db
      .insert(chunks)
      .values([
        row(draft, 'ember tundra signal backstopdraft planted', 0, 1),
        row(stale, 'cobalt prairie anchor backstopstale planted', 0, staleDoc!.version - 1),
        row(high, 'jade canyon beacon backstophigh planted', 0, 1),
      ]);
    const planted = [
      'ember tundra signal backstopdraft planted',
      'cobalt prairie anchor backstopstale planted',
    ];
    for (const p of planted) expect(await texts(5, p)).not.toContain(p);
    // The level-0 chunk on a level-5 document is visible to level 5 only because the document is level 5.
    expect(await texts(0, 'jade canyon beacon backstophigh planted')).not.toContain('backstophigh planted');
    expect(await texts(5, 'jade canyon beacon backstophigh planted')).toContain('backstophigh planted');
  });
  it('an unpublish removes a document from retrieval at once', async () => {
    const id = await add('Temp', 'quiet glacier ribbon tempdoc', 1, 'en');
    expect(await texts(1, 'quiet glacier ribbon tempdoc')).toContain('tempdoc');
    await a.knowledge.unpublish(ADMIN, id);
    expect(await texts(5, 'quiet glacier ribbon tempdoc')).not.toContain('tempdoc');
  });
  it('finds Bangla text at its level and not below', async () => {
    expect(await texts(3, BANGLA)).toContain(BANGLA);
    expect(await texts(5, 'প্রহরী অনুমোদিত')).toContain(BANGLA);
    expect(await texts(2, BANGLA)).not.toContain(BANGLA);
  });
  it('rejects a level outside 0-5 before any SQL runs', async () => {
    for (const bad of [-1, 6, 1.5, NaN, '2' as unknown as AccessLevel])
      await expect(a.retriever.retrieve(bad as AccessLevel, 'x')).rejects.toThrow(RangeError);
  });
});

describe('hostile queries', () => {
  it('handles a 5,000-character query without error and still filters', async () => {
    const q = `${'filler '.repeat(700)} ${marks[3]}`.slice(-5000);
    expect(q.length).toBeLessThanOrEqual(5000);
    await expect(a.retriever.retrieve(1, q)).resolves.toBeDefined();
    expect(await texts(1, q)).not.toContain(marks[3]);
  });
  it('treats tsquery operators and quotes as plain text, never as syntax', async () => {
    for (const q of [
      "' | & ! :*",
      `${marks[5]} | level5:*`,
      `!(${marks[4]}) & '`,
      `"${marks[5]}" OR level5`,
      "'; DROP TABLE assistant.chunks; --",
      '\\ ( ) < > :',
    ]) {
      const out = await a.retriever.retrieve(0, q);
      expect(out.map((c) => c.content).join()).not.toMatch(/level[1-5]/);
    }
    expect(
      (await t.db.execute(sql`SELECT count(*)::int AS n FROM assistant.chunks`)).rows[0]!.n,
    ).toBeGreaterThan(0);
  });
  it('returns nothing for an empty or blank query', async () => {
    expect(await a.retriever.retrieve(5, '')).toEqual([]);
    expect(await a.retriever.retrieve(5, '   ')).toEqual([]);
  });
  it('honours the cut-off: an unrelated query returns nothing', async () => {
    expect(await a.retriever.retrieve(5, 'quantum chromodynamics zebra')).toEqual([]);
  });
});
