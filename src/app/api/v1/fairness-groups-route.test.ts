import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { createGroups } from '@/modules/trust';
import { POST } from './staff/fairness-groups/route';

// The real service over a database that throws if touched: a refusal must come before any query.
const noDb = new Proxy(
  {},
  {
    get: () => {
      throw new Error('database touched');
    },
  },
) as never;
let session: SessionUser | null = null;
const idempotent = vi.fn((_k: string | null, _u: string, fn: () => Promise<Response>) => fn());
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  groups: createGroups({ db: noDb, audit: noDb }),
  idempotent: idempotent as unknown as Container['idempotent'],
};
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});

const user = (n: number, role: string, mfaVerified = true) =>
  ({ id: `00000000-0000-4000-8000-00000000f${n}00`, role, mfaVerified }) as unknown as SessionUser;
const good = { kind: 'district', district: 'Dhaka', division: 'Dhaka' };
const post = (body: unknown) =>
  POST(
    new Request('http://localhost:3000/api/v1/staff/fairness-groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'k1' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );

describe('POST /api/v1/staff/fairness-groups', () => {
  it('no session -> 401', async () => {
    session = null;
    expect((await post(good)).status).toBe(401);
  });

  it('every other role, and an hr_admin without a second factor -> 403 before any query', async () => {
    const refused = ['hr_recruiter', 'panel', 'sys_admin', 'candidate', 'employee'].map((r, i) => user(i, r));
    for (const u of [...refused, user(9, 'hr_admin', false)]) {
      session = u;
      expect((await post(good)).status).toBe(403);
    }
  });

  it('a body outside the schema -> 400', async () => {
    session = user(6, 'hr_admin');
    for (const body of [
      { ...good, extra: 1 },
      { ...good, division: 'Comilla' },
      { ...good, district: '\u0000' },
      { kind: 'university', name: 'X', type: 'other' },
      { kind: 'university', name: 'a'.repeat(151), type: 'public' },
      { kind: 'university', name: '   ', type: 'public' },
    ])
      expect((await post(body)).status).toBe(400);
  });

  it('passes the Idempotency-Key, scoped to the path and the user', async () => {
    session = user(7, 'hr_admin');
    idempotent.mockClear();
    await post({ ...good, extra: 1 });
    expect(idempotent).toHaveBeenCalledWith(expect.stringContaining('k1'), session.id, expect.any(Function));
  });

  it('P7-11: the 61st request in a minute -> 429 for that user only', async () => {
    session = user(8, 'hr_admin');
    const bad = { ...good, extra: 1 };
    for (let i = 0; i < 60; i++) expect((await post(bad)).status).toBe(400);
    expect((await post(bad)).status).toBe(429);
    session = user(5, 'hr_admin');
    expect((await post(bad)).status).toBe(400);
  });
});
