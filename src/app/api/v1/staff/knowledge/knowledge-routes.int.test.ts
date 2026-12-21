import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { createIdempotency } from '@/shared/http/idempotency';
import { startTestDb, type TestDb } from '../../../../../../tests/helpers/db';
import { ADMIN, buildAssistant, clock } from '../../../../../../tests/helpers/assistant';
import { CAND, EMP, HR, PANEL, SYS, U } from '../../../../../../tests/helpers/onboarding';
import { GET, POST } from './route';
import { PATCH } from './[id]/route';
import { POST as PUBLISH } from './[id]/publish/route';
import { POST as UNPUBLISH } from './[id]/unpublish/route';

let t: TestDb;
let session: SessionUser | null = null;
const ORIGIN = 'http://localhost:3000';
const draft = { title: 'Leave policy', lang: 'en', body: 'Body text', level: 2 };

const call = (
  handler: (r: Request, c: never) => Promise<Response>,
  method: string,
  opts: { id?: string; body?: unknown; key?: string | null } = {},
) => {
  const id = opts.id ?? U(77);
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
  if (opts.key !== null) headers['idempotency-key'] = opts.key ?? crypto.randomUUID();
  return handler(
    new Request(`${ORIGIN}/api/v1/staff/knowledge`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    { params: Promise.resolve({ id }) } as never,
  );
};

beforeAll(async () => {
  t = await startTestDb();
  (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
    identity: { getSessionUser: async () => session } as unknown as Container['identity'],
    idempotent: createIdempotency(t.db, clock),
    assistant: buildAssistant(t) as unknown as Container['assistant'],
  };
}, 180_000);
afterAll(async () => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
  await t?.stop();
});

describe('authorisation on every knowledge route', () => {
  const calls = [
    (_id: string) => call(GET, 'GET', { key: null }),
    (_id: string) => call(POST, 'POST', { body: draft }),
    (id: string) => call(PATCH, 'PATCH', { id, body: { title: 'x' } }),
    (id: string) => call(PUBLISH, 'POST', { id }),
    (id: string) => call(UNPUBLISH, 'POST', { id }),
  ];
  it('anonymous gets 401', async () => {
    session = null;
    for (const c of calls) expect((await c(U(77))).status).toBe(401);
  });
  it('recruiter, panel, sys_admin, candidate, employee and an admin without MFA get 403', async () => {
    for (const u of [HR, PANEL, SYS, CAND, EMP, { ...ADMIN, mfaVerified: false }]) {
      session = u;
      for (const c of calls) expect((await c(U(77))).status).toBe(403);
    }
  });
  it('writes nothing for a refused caller', async () => {
    session = HR;
    await call(POST, 'POST', { body: draft });
    session = ADMIN;
    const list = (await (await call(GET, 'GET', { key: null })).json()) as unknown[];
    expect(list).toEqual([]);
  });
});

describe('the hr_admin path', () => {
  it('creates, edits, publishes, unpublishes; POST and PATCH replay by Idempotency-Key', async () => {
    session = ADMIN;
    const key = crypto.randomUUID();
    const first = await call(POST, 'POST', { body: draft, key });
    expect(first.status).toBe(201);
    const { id } = (await first.json()) as { id: string };
    const again = await call(POST, 'POST', { body: draft, key });
    expect(((await again.json()) as { id: string }).id).toBe(id);
    expect(((await (await call(GET, 'GET', { key: null })).json()) as unknown[]).length).toBe(1);

    expect((await call(PATCH, 'PATCH', { id, body: { level: 3 } })).status).toBe(200);
    expect(await (await call(PUBLISH, 'POST', { id })).json()).toMatchObject({
      status: 'published',
      level: 3,
    });
    expect(await (await call(PATCH, 'PATCH', { id, body: { body: 'new' } })).json()).toMatchObject({
      status: 'draft',
    });
    expect((await call(UNPUBLISH, 'POST', { id })).status).toBe(200);
  });
  it('requires an Idempotency-Key on POST and PATCH', async () => {
    session = ADMIN;
    expect((await call(POST, 'POST', { body: draft, key: null })).status).toBe(400);
    expect((await call(PATCH, 'PATCH', { body: { title: 'x' }, key: null })).status).toBe(400);
  });
  it('rejects unknown keys, bad levels and an unknown document', async () => {
    session = ADMIN;
    expect((await call(POST, 'POST', { body: { ...draft, status: 'published' } })).status).toBe(400);
    expect((await call(POST, 'POST', { body: { ...draft, level: 9 } })).status).toBe(400);
    expect((await call(PATCH, 'PATCH', { body: {} })).status).toBe(400);
    expect((await call(PATCH, 'PATCH', { id: U(78), body: { title: 'x' } })).status).toBe(404);
    expect((await call(PUBLISH, 'POST', { id: 'nope' })).status).toBe(404);
  });
});
