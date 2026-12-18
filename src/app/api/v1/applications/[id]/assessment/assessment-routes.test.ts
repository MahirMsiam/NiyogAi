import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { DomainError, err, ok } from '@/shared/kernel';
import { GET as overview } from './route';
import { GET as getStage, PATCH as patchStage } from './stages/[n]/route';
import { POST as start } from './stages/[n]/start/route';
import { POST as submit } from './stages/[n]/submit/route';

const ME = '00000000-0000-4000-8000-0000000000c1';
const APP = '00000000-0000-4000-8000-0000000000a9';
let session: SessionUser | null;
const user = (role = 'candidate', id = ME) => ({ id, role, accessLevel: 1 }) as unknown as SessionUser;

// Stand-in for the service: only the owner's application exists, anyone else gets not_found.
const mine = (u: { id: string }) => u.id === ME;
const notFound = () => err(new DomainError('not_found', 'Assessment not found'));
const assessment = {
  overview: vi.fn(async (u: { id: string }) =>
    mine(u) ? ok({ closesAt: new Date(0), stages: [] }) : notFound(),
  ),
  start: vi.fn(async (u: { id: string }) => (mine(u) ? ok({ stage: 1 }) : notFound())),
  get: vi.fn(async (u: { id: string }) => (mine(u) ? ok({ stage: 1 }) : notFound())),
  save: vi.fn(async (u: { id: string }) => (mine(u) ? ok({ savedAt: new Date(0) }) : notFound())),
  submit: vi.fn(async (u: { id: string }) => (mine(u) ? ok({ next: 2 }) : notFound())),
};
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  assessment: assessment as unknown as Container['assessment'],
};
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});
beforeEach(() => {
  session = user();
  vi.clearAllMocks();
});

const url = (n?: string) =>
  `http://localhost:3000/api/v1/applications/${APP}/assessment${n ? `/stages/${n}` : ''}`;
const ctx = (n?: string) => ({ params: Promise.resolve({ id: APP, n }) }) as never;
const body = (b: unknown) => ({
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b),
});
const calls = (n = '1') => [
  () => overview(new Request(url()), ctx()),
  () => getStage(new Request(url(n)), ctx(n)),
  () => patchStage(new Request(url(n), body({ answers: [] })), ctx(n)),
  () => start(new Request(`${url(n)}/start`, { method: 'POST' }), ctx(n)),
  () => submit(new Request(`${url(n)}/submit`, { method: 'POST' }), ctx(n)),
];

describe('assessment routes', () => {
  it('no session -> 401 on every route', async () => {
    session = null;
    for (const call of calls()) expect((await call()).status).toBe(401);
  });

  it('staff -> 403', async () => {
    session = user('hr_admin');
    for (const call of calls()) expect((await call()).status).toBe(403);
  });

  it('another user gets 404 from the service, never the data', async () => {
    session = user('candidate', '00000000-0000-4000-8000-0000000000c2');
    for (const call of calls()) {
      const res = await call();
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ code: 'not_found' });
    }
  });

  it.each(['0', '4', 'x', '1.5'])('stage %s -> 400 and the service is not called', async (n) => {
    for (const call of calls(n).slice(1)) expect((await call()).status).toBe(400);
    expect(assessment.get).not.toHaveBeenCalled();
    expect(assessment.start).not.toHaveBeenCalled();
  });

  it('the owner reaches the service with the stage as a number', async () => {
    for (const call of calls('2')) expect((await call()).status).toBe(200);
    expect(assessment.start).toHaveBeenCalledWith({ id: ME }, APP, 2);
    expect(assessment.submit).toHaveBeenCalledWith({ id: ME }, APP, 2);
  });

  it('autosave body is validated before the service sees it', async () => {
    const bad = await patchStage(new Request(url('1'), body({ answers: [{ questionId: 5 }] })), ctx('1'));
    expect(bad.status).toBe(400);
    expect(assessment.save).not.toHaveBeenCalled();
    const good = { answers: [{ questionId: 'q', choice: 1 }], integrity: { pastes: 2, tabSwitches: 1 } };
    expect((await patchStage(new Request(url('1'), body(good)), ctx('1'))).status).toBe(200);
    expect(assessment.save).toHaveBeenCalledWith({ id: ME }, APP, 1, good);
  });
});
