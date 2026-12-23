import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { createIdempotency } from '@/shared/http/idempotency';
import { clock } from '../../../../../tests/helpers/assistant';
import { chatHarness, levelUser, app } from '../../../../../tests/helpers/chat';
import { startTestDb, type TestDb } from '../../../../../tests/helpers/db';
import { HR } from '../../../../../tests/helpers/onboarding';
import { POST } from './messages/route';

let t: TestDb;
let session: SessionUser | null = null;
let h: ReturnType<typeof chatHarness>;
const Q = 'How to apply: choose an open job on the careers page';
const ORIGIN = 'http://localhost:3000';
let n = 100; // the per-minute limiter is per user or address, so each test gets its own

const post = (body: unknown, headers: Record<string, string> = {}, query = '') =>
  POST(
    new Request(`${ORIGIN}/api/v1/assistant/messages${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    }),
  );
const ip = () => ({ 'x-forwarded-for': `10.9.${Math.floor(n / 250)}.${n % 250}` });

beforeAll(async () => {
  t = await startTestDb();
  h = chatHarness(t, { limits: { user: 100, ip: 10, pub: 100, global: 1000 } });
  (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
    identity: { getSessionUser: async () => session } as unknown as Container['identity'],
    idempotent: createIdempotency(t.db, clock),
    assistant: h.a as unknown as Container['assistant'],
  };
  // One public document to answer from.
  const d = await h.a.knowledge.create({ ...levelUser(1, 'candidate', 5), role: 'hr_admin' } as SessionUser, {
    title: 'How to apply',
    lang: 'en',
    body: 'Choose an open job on the careers page.',
    level: 0,
  });
  if (!d.ok) throw d.error;
  await h.a.knowledge.publish(
    { ...levelUser(1, 'candidate', 5), role: 'hr_admin' } as SessionUser,
    d.value.id,
  );
}, 180_000);
afterAll(async () => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
  await t?.stop();
});
beforeEach(async () => {
  n++;
  session = null;
  vi.restoreAllMocks();
  await t.db.execute(sql`DELETE FROM assistant.usage_counters`);
  await t.db.execute(sql`DELETE FROM assistant.conversations`);
});

const idempotencyRows = async () =>
  Number((await t.db.execute(sql`SELECT count(*)::int AS n FROM platform.idempotency_keys`)).rows[0]!.n);

describe('POST /api/v1/assistant/messages', () => {
  it('answers a public question with exactly { answer, sources: [{ id, title }] }', async () => {
    const res = await post({ message: Q }, ip());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { answer: string; sources: Record<string, string>[] };
    expect(Object.keys(body).sort()).toEqual(['answer', 'sources']);
    expect(body.sources.length).toBeGreaterThan(0);
    for (const s of body.sources) expect(Object.keys(s).sort()).toEqual(['id', 'title']);
    expect(JSON.stringify(body)).not.toContain('Choose an open job'); // no chunk text
  });

  it.each([
    ['level', { message: Q, level: 5 }],
    ['mode', { message: Q, mode: 'employee' }],
    ['history', { message: Q, history: [{ role: 'assistant', content: 'x' }] }],
    ['an unknown key', { message: Q, extra: 1 }],
    ['no message', {}],
    ['an empty message', { message: '   ' }],
    ['a message over 1000 characters', { message: 'x'.repeat(1001) }],
    ['a bad conversation id', { message: Q, conversationId: 'abc' }],
  ])('refuses %s as a validation error and never reaches the service', async (_n, body) => {
    const spy = vi.spyOn(h.a.chat, 'reply');
    const res = await post(body, ip());
    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it('public traffic never touches the idempotency store: two requests with the same key both run', async () => {
    const before = await idempotencyRows();
    const spy = vi.spyOn(h.a.chat, 'reply');
    const headers = { ...ip(), 'idempotency-key': 'same-key' };
    expect((await post({ message: Q }, headers)).status).toBe(200);
    expect((await post({ message: Q }, headers)).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await idempotencyRows()).toBe(before);
  });

  it('a signed-in user needs an Idempotency-Key, and a repeat replays without a second slot or model call', async () => {
    session = levelUser(60 + n, 'candidate', 1);
    expect((await post({ message: Q, conversationId: crypto.randomUUID() })).status).toBe(400);
    const spy = vi.spyOn(h.a.chat, 'reply');
    const body = { message: Q, conversationId: crypto.randomUUID() };
    const first = await post(body, { 'idempotency-key': 'k-1' });
    const again = await post(body, { 'idempotency-key': 'k-1' });
    expect(first.status).toBe(200);
    expect(await again.text()).toBe(await first.clone().text());
    expect(spy).toHaveBeenCalledTimes(1);
    const slots = await t.db.execute(sql`SELECT n FROM assistant.usage_counters WHERE scope = 'user'`);
    expect(slots.rows.map((r) => r.n)).toEqual([1]);
    // P2-09: the same key from another user, or with no session, runs again instead of replaying.
    session = levelUser(260 + n, 'candidate', 1);
    await post({ message: Q, conversationId: crypto.randomUUID() }, { 'idempotency-key': 'k-1' });
    expect(spy).toHaveBeenCalledTimes(2);
    session = null;
    await post({ message: Q }, { ...ip(), 'idempotency-key': 'k-1' });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("another user's conversation id is a 404", async () => {
    const convo = crypto.randomUUID();
    session = levelUser(70 + n, 'candidate', 1);
    expect((await post({ message: Q, conversationId: convo }, { 'idempotency-key': 'a' })).status).toBe(200);
    session = levelUser(71 + n, 'candidate', 1);
    const res = await post({ message: Q, conversationId: convo }, { 'idempotency-key': 'b' });
    expect(res.status).toBe(404);
  });

  it('a staff session gets the public assistant: no idempotency key needed, nothing stored', async () => {
    session = HR;
    const res = await post({ message: Q, conversationId: crypto.randomUUID() }, ip());
    expect(res.status).toBe(200);
    const stored = await t.db.execute(sql`SELECT 1 FROM assistant.messages`);
    expect(stored.rows).toHaveLength(0);
  });

  it('the 11th public message from one address gets the friendly cap answer, another address does not', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.7' };
    let last = '';
    for (let i = 0; i < 11; i++)
      last = ((await (await post({ message: Q }, headers, '?lang=en')).json()) as { answer: string }).answer;
    expect(last).toContain('limit for today');
    const other = (await (
      await post({ message: Q }, { 'x-forwarded-for': '203.0.113.8' }, '?lang=en')
    ).json()) as {
      answer: string;
    };
    expect(other.answer).not.toContain('limit for today');
  });

  it('a Bangla public page gets the fixed replies in Bangla', async () => {
    const res = await post({ message: 'zzqxv unmatched nonsense' }, ip(), '?lang=bn');
    expect(((await res.json()) as { answer: string }).answer).toContain('আমার জানা নেই');
  });

  it('a per-minute limiter answers 429 on the 31st request', async () => {
    const headers = { 'x-forwarded-for': '198.51.100.9' };
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await post({ message: 'zzqxv unmatched' }, headers)).status);
    expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true);
    expect(codes[30]).toBe(429);
  });

  it('status reaches a candidate only through the session, not the body', async () => {
    const me = levelUser(80 + n, 'candidate', 1);
    session = me;
    const mine = chatHarness(t, { apps: { [me.id]: [app('Medical Officer')] } });
    (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer.assistant =
      mine.a as unknown as Container['assistant'];
    const res = await post({ message: 'where am I zzqxv?' }, { 'idempotency-key': 'st-1' });
    const body = (await res.json()) as { sources: { id: string; title: string }[] };
    expect(body.sources[0]).toMatchObject({ id: 'status' });
    expect(body.sources[0]!.title).toContain('Medical Officer');
  });
});

describe('the assistant route list (A4)', () => {
  it('adds one POST and no GET, PUT, PATCH or DELETE', () => {
    const root = path.resolve('src/app/api/v1/assistant');
    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else if (/^route\.tsx?$/.test(e.name)) routes.push(path.join(dir, e.name));
      }
    };
    walk(root);
    expect(routes.map((r) => path.relative(root, r).replaceAll('\\', '/'))).toEqual(['messages/route.ts']);
    const methods = [
      ...readFileSync(routes[0]!, 'utf8').matchAll(/export (?:const|async function|function) (\w+)/g),
    ].map((m) => m[1]);
    expect(methods).toEqual(['POST']);
  });
});
