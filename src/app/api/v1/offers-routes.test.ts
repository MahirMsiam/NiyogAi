import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { DomainError, err, ok } from '@/shared/kernel';
import { GET as readOffer } from './offers/[id]/route';
import { POST as accept } from './offers/[id]/accept/route';
import { POST as decline } from './offers/[id]/decline/route';
import { GET as listOffers, POST as draft } from './staff/offers/route';
import { POST as approve } from './staff/offers/[id]/approve/route';
import { POST as withdraw } from './staff/offers/[id]/withdraw/route';
import { GET as readFeedback } from './feedback/[applicationId]/route';

const U = '00000000-0000-4000-8000-0000000000d1';
const ID = '00000000-0000-4000-8000-0000000000a9';
let session: SessionUser | null;
let reply: () => unknown;
let n = 0; // the limiter is per user id, so each test gets its own

const svc = () => vi.fn(async () => reply() as never);
const offers = {
  draft: svc(),
  approve: svc(),
  withdraw: svc(),
  list: svc(),
  accept: svc(),
  decline: svc(),
  getForCandidate: svc(),
};
const idempotent = vi.fn((_k: unknown, _u: unknown, fn: () => Promise<Response>) => fn());
const feedback = { getForUser: svc() };
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  onboarding: { offers } as unknown as Container['onboarding'],
  feedback: feedback as unknown as Container['feedback'],
  idempotent: idempotent as unknown as Container['idempotent'],
};
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});
beforeEach(() => {
  session = {
    id: `${U.slice(0, -4)}${String(n++).padStart(4, '0')}`,
    role: 'hr_admin',
    accessLevel: 1,
  } as unknown as SessionUser;
  reply = () => ok({ done: true });
  vi.clearAllMocks();
});

const base = 'http://localhost:3000/api/v1';
const json = (method: string, b?: unknown, extra: Record<string, string> = {}) => ({
  method,
  headers: { 'content-type': 'application/json', 'idempotency-key': 'k1', ...extra },
  ...(b === undefined ? {} : { body: JSON.stringify(b) }),
});
const ctx = { params: Promise.resolve({ id: ID, applicationId: ID }) } as never;
const good = {
  applicationId: ID,
  salary: 50000,
  joiningDate: '2027-02-01',
  location: 'Dhaka',
  reportingManagerName: 'A B',
  reportingManagerEmail: 'a@b.test',
};

// [name, call, service method, is POST, a body that fails Zod (or null)]
const routes: [string, (b?: unknown) => Promise<Response>, { mock: unknown }, boolean, unknown][] = [
  [
    'read offer',
    () => readOffer(new Request(`${base}/offers/${ID}`), ctx),
    offers.getForCandidate,
    false,
    null,
  ],
  [
    'accept',
    (b) => accept(new Request(`${base}/x`, json('POST', b ?? { fullName: 'A B' })), ctx),
    offers.accept,
    true,
    {},
  ],
  ['decline', () => decline(new Request(`${base}/x`, json('POST')), ctx), offers.decline, true, null],
  ['list', () => listOffers(new Request(`${base}/staff/offers`), ctx), offers.list, false, null],
  [
    'draft',
    (b) => draft(new Request(`${base}/x`, json('POST', b ?? good)), ctx),
    offers.draft,
    true,
    { ...good, salary: 'x' },
  ],
  [
    'approve',
    (b) => approve(new Request(`${base}/x`, json('POST', b ?? { expectedVersion: 1 })), ctx),
    offers.approve,
    true,
    { expectedVersion: 'a' },
  ],
  [
    'withdraw',
    (b) => withdraw(new Request(`${base}/x`, json('POST', b ?? { reason: 'a long enough reason' })), ctx),
    offers.withdraw,
    true,
    { reason: 'x'.repeat(2001) },
  ],
];

describe('offer routes', () => {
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
  ])('%s from the service -> %i', async (code, status) => {
    reply = () => err(new DomainError(code as 'forbidden', 'nope'));
    for (const [, call] of routes) expect((await call()).status).toBe(status);
  });

  it.each(routes.filter((r) => r[4] !== null))(
    '%s: invalid body -> 400, service untouched',
    async (_n, call, svcFn, _p, bad) => {
      expect((await call(bad)).status).toBe(400);
      expect(svcFn.mock).toMatchObject({ calls: [] });
    },
  );

  it('every POST replays by Idempotency-Key, and no GET does', async () => {
    for (const [, call, , isPost] of routes) {
      idempotent.mockClear();
      await call();
      expect(idempotent).toHaveBeenCalledTimes(isPost ? 1 : 0);
    }
  });

  it('a draft without an Idempotency-Key is refused by the real idempotency layer', async () => {
    const { createIdempotency } = await import('@/shared/http/idempotency');
    const real = createIdempotency({} as never, { now: () => new Date() });
    (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer.idempotent = real;
    const res = await draft(
      new Request(`${base}/x`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(good),
      }),
      ctx,
    );
    (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer.idempotent =
      idempotent as unknown as Container['idempotent'];
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'validation_failed' });
    expect(offers.draft.mock).toMatchObject({ calls: [] });
  });

  it('the offer id comes from the path, never the body', async () => {
    await approve(new Request(`${base}/x`, json('POST', { expectedVersion: 2, offerId: 'evil' })), ctx);
    expect(offers.approve).toHaveBeenCalledWith(expect.anything(), { offerId: ID, expectedVersion: 2 });
    await accept(new Request(`${base}/x`, json('POST', { fullName: 'A', offerId: 'evil' })), ctx);
    expect(offers.accept).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ offerId: ID }));
  });

  it('an employee can still read their own offer and feedback', async () => {
    session = { id: U, role: 'employee', accessLevel: 3 } as unknown as SessionUser;
    expect((await readOffer(new Request(`${base}/offers/${ID}`), ctx)).status).toBe(200);
    expect((await readFeedback(new Request(`${base}/feedback/${ID}`), ctx)).status).toBe(200);
    expect(offers.getForCandidate).toHaveBeenCalledWith(expect.objectContaining({ role: 'employee' }), ID);
  });

  it('accept passes the forwarded address, or null when absent', async () => {
    await accept(
      new Request(`${base}/x`, json('POST', { fullName: 'A' }, { 'x-forwarded-for': '203.0.113.9' })),
      ctx,
    );
    expect(offers.accept).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ ip: '203.0.113.9' }),
    );
    await accept(new Request(`${base}/x`, json('POST', { fullName: 'A' })), ctx);
    expect(offers.accept).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ ip: null }));
  });
});
