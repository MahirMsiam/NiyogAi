import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { DomainError, err, ok } from '@/shared/kernel';
import { GET as getOne, POST as answer } from './me/check-ins/[id]/route';
import { GET as listMine } from './me/check-ins/route';
import { GET as listStaff } from './staff/check-ins/route';

const U = '00000000-0000-4000-8000-0000000000e2';
const ID = '00000000-0000-4000-8000-0000000000b8';
let session: SessionUser | null;
let reply: () => unknown;
let n = 0; // the limiter is per user id, so each test gets its own

const svc = () => vi.fn(async () => reply() as never);
const checkIns = { listMine: svc(), getMine: svc(), answer: svc(), listForStaff: svc() };
const idempotent = vi.fn((_k: unknown, _u: unknown, fn: () => Promise<Response>) => fn());
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  onboarding: { checkIns } as unknown as Container['onboarding'],
  idempotent: idempotent as unknown as Container['idempotent'],
};
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});
beforeEach(() => {
  session = {
    id: `${U.slice(0, -4)}${String(n++).padStart(4, '0')}`,
    role: 'employee',
  } as unknown as SessionUser;
  reply = () => ok({ done: true });
  vi.clearAllMocks();
});

const base = 'http://localhost:3000/api/v1';
const ctx = { params: Promise.resolve({ id: ID }) } as never;
const post = (body: unknown, headers: Record<string, string> = { 'idempotency-key': 'k1' }) =>
  answer(
    new Request(`${base}/me/check-ins/${ID}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    ctx,
  );
const GOOD = { answers: [4, 4, 4, 4], understood: true };

// [name, call, service method, is POST]
const routes: [string, () => Promise<Response>, { mock: unknown }, boolean][] = [
  ['list mine', () => listMine(new Request(`${base}/me/check-ins`), ctx), checkIns.listMine, false],
  ['get one', () => getOne(new Request(`${base}/me/check-ins/${ID}`), ctx), checkIns.getMine, false],
  ['answer', () => post(GOOD), checkIns.answer, true],
  [
    'staff list',
    () => listStaff(new Request(`${base}/staff/check-ins?band=high`), ctx),
    checkIns.listForStaff,
    false,
  ],
];

describe('check-in routes', () => {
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
    ['validation_failed', 400],
  ])('%s from the service -> %i', async (code, status) => {
    reply = () => err(new DomainError(code as 'forbidden', 'nope'));
    for (const [, call] of routes) expect((await call()).status).toBe(status);
  });

  it('every POST replays by Idempotency-Key, and no GET does', async () => {
    for (const [, call, , isPost] of routes) {
      idempotent.mockClear();
      await call();
      expect(idempotent).toHaveBeenCalledTimes(isPost ? 1 : 0);
    }
  });

  it('an answer without an Idempotency-Key is refused by the real idempotency layer', async () => {
    const { createIdempotency } = await import('@/shared/http/idempotency');
    const g = (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer;
    g.idempotent = createIdempotency({} as never, { now: () => new Date() });
    const res = await post(GOOD, {});
    g.idempotent = idempotent as unknown as Container['idempotent'];
    expect(res.status).toBe(400);
    expect(checkIns.answer.mock).toMatchObject({ calls: [] });
  });

  it('a malformed body is refused before the service', async () => {
    for (const bad of [
      {},
      { answers: 'x' },
      { answers: [1, 2, 3, 4], understood: 'yes' },
      { answers: new Array(11).fill(1) },
    ])
      expect((await post(bad)).status).toBe(400);
    expect(checkIns.answer.mock).toMatchObject({ calls: [] });
  });

  it('the check-in id comes from the path, never the body', async () => {
    await post({ ...GOOD, id: 'evil', employeeId: 'evil' });
    expect(checkIns.answer).toHaveBeenCalledWith(
      expect.anything(),
      ID,
      expect.not.objectContaining({ id: 'evil', employeeId: 'evil' }),
    );
  });

  it('the staff list passes the band filter from the query', async () => {
    await listStaff(new Request(`${base}/staff/check-ins?band=low`), ctx);
    expect(checkIns.listForStaff).toHaveBeenCalledWith(expect.anything(), { band: 'low' });
  });
});
