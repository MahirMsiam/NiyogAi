import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { DomainError, err, ok } from '@/shared/kernel';
import { POST as answer } from './practice/sessions/[id]/answers/route';
import { GET as getOne } from './practice/sessions/[id]/route';
import { POST as start } from './practice/sessions/route';

const U = '00000000-0000-4000-8000-0000000000e2';
const ID = '00000000-0000-4000-8000-0000000000b8';
const Q = '00000000-0000-4000-8000-0000000000b9';
let session: SessionUser | null;
let reply: () => unknown;
let n = 0;

const svc = () => vi.fn(async () => reply() as never);
const practice = { start: svc(), answer: svc(), get: svc() };
const idempotent = vi.fn((_k: unknown, _u: unknown, fn: () => Promise<Response>) => fn());
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  assistant: { practice } as unknown as Container['assistant'],
  idempotent: idempotent as unknown as Container['idempotent'],
};
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});
beforeEach(() => {
  session = {
    id: `${U.slice(0, -4)}${String(n++).padStart(4, '0')}`,
    role: 'candidate',
  } as unknown as SessionUser;
  reply = () => ok({ status: 'next', answered: 1 });
  vi.clearAllMocks();
});

const base = 'http://localhost:3000/api/v1/practice/sessions';
const ctx = { params: Promise.resolve({ id: ID }) } as never;
const headers = { 'idempotency-key': 'k1' };
const startReq = (body: unknown) =>
  start(
    new Request(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    ctx,
  );
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
async function answerReq(
  fields: Record<string, string> = { questionId: Q, lang: 'en' },
  bytes: Uint8Array = WEBM,
) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('audio', new File([bytes as BlobPart], 'a.webm', { type: 'audio/webm' }));
  // readUpload wants a Content-Length, which a FormData body does not carry until it is serialised.
  const res = new Response(form);
  const body = await res.arrayBuffer();
  return new Request(`${base}/${ID}/answers`, {
    method: 'POST',
    headers: {
      ...headers,
      'content-type': res.headers.get('content-type')!,
      'content-length': String(body.byteLength),
    },
    body,
  });
}
const routes: [string, () => Promise<Response>, { mock: unknown }][] = [
  ['start', () => startReq({ family: 'field-counsellor', lang: 'en' }), practice.start],
  ['answer', async () => answer(await answerReq(), ctx), practice.answer],
  ['get', () => getOne(new Request(`${base}/${ID}`), ctx), practice.get],
];

describe('practice routes', () => {
  it.each(routes)('%s: no session -> 401, service untouched', async (_n, call, svcFn) => {
    session = null;
    expect((await call()).status).toBe(401);
    expect(svcFn.mock).toMatchObject({ calls: [] });
  });

  it.each(routes)('%s: calls exactly one service method', async (_n, call, svcFn) => {
    expect((await call()).status).toBeLessThan(300);
    expect(svcFn.mock).toMatchObject({ calls: [expect.anything()] });
  });

  it.each([
    ['forbidden', 403],
    ['not_found', 404],
    ['conflict', 409],
  ])('%s from the service -> %i (staff, another user, a finished session)', async (code, status) => {
    reply = () => err(new DomainError(code as 'forbidden', 'nope'));
    for (const [, call] of routes) expect((await call()).status).toBe(status);
  });

  it('the POSTs replay by Idempotency-Key and the GET does not', async () => {
    for (const [name, call] of routes) {
      idempotent.mockClear();
      await call();
      expect(idempotent).toHaveBeenCalledTimes(name === 'get' ? 0 : 1);
    }
  });

  it('refuses unknown fields, a bad id, a bad language and audio that is not audio', async () => {
    expect((await startReq({ family: 'x', lang: 'en', extra: 1 })).status).toBe(400);
    expect((await startReq({ family: 'x', lang: 'fr' })).status).toBe(400);
    expect(
      (await answer(await answerReq({ questionId: Q, lang: 'en', applicationId: ID }), ctx)).status,
    ).toBe(400);
    expect((await answer(await answerReq({ questionId: 'nope', lang: 'en' }), ctx)).status).toBe(400);
    expect(
      (await answer(await answerReq(undefined, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), ctx)).status,
    ).toBe(400);
    expect(
      (await getOne(new Request(`${base}/x`), { params: Promise.resolve({ id: 'x' }) } as never)).status,
    ).toBe(404);
    expect(practice.answer.mock).toMatchObject({ calls: [] });
  });
});

describe('no staff read of practice (A8)', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
  it('no staff route or page mentions practice', () => {
    const files = [...walk('src/app/api/v1/staff'), ...walk('src/app/[locale]/(staff)')];
    expect(files.filter((f) => /practice/i.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
