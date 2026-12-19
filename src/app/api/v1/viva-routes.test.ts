import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { DomainError, err, ok } from '@/shared/kernel';
import { POST as book } from './bookings/route';
import { POST as reschedule } from './bookings/[id]/reschedule/route';
import { GET as openSlots } from './viva/slots/route';
import { POST as reopen } from './staff/applications/[id]/viva-reopen/route';
import { GET as brief } from './staff/bookings/[id]/brief/route';
import { POST as noShow } from './staff/bookings/[id]/no-show/route';
import { POST as outcome } from './staff/bookings/[id]/outcome/route';
import { GET as readScores, POST as submitScores } from './staff/bookings/[id]/scores/route';
import { GET as mine } from './staff/viva/mine/route';
import { GET as listSlots, POST as createSlot } from './staff/viva/slots/route';
import { DELETE as removeSlot } from './staff/viva/slots/[id]/route';
import { DELETE as removeMember } from './staff/viva/slots/[id]/members/[memberId]/route';

const U = '00000000-0000-4000-8000-0000000000c1';
const ID = '00000000-0000-4000-8000-0000000000a9';
const MEMBER = '00000000-0000-4000-8000-0000000000b2';
let session: SessionUser | null;
let reply: () => unknown;
let n = 0; // the limiter is per user id, so each test gets its own

const svc = () => vi.fn(async () => reply() as never);
const scheduling = {
  slots: { create: svc(), list: svc(), remove: svc(), removeMember: svc() },
  bookings: { openSlots: svc(), book: svc(), reschedule: svc() },
  scoring: { submit: svc(), read: svc() },
  outcome: { record: svc(), recordNoShow: svc(), reopen: svc() },
  views: { myVivas: svc(), brief: svc() },
};
const idempotent = vi.fn((_k: unknown, _u: unknown, fn: () => Promise<Response>) => fn());
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  scheduling: scheduling as unknown as Container['scheduling'],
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
const json = (method: string, b?: unknown) => ({
  method,
  headers: { 'content-type': 'application/json', 'idempotency-key': 'k1' },
  ...(b === undefined ? {} : { body: JSON.stringify(b) }),
});
const ctx = { params: Promise.resolve({ id: ID, memberId: MEMBER }) } as never;
const ratings = { knowledge: 3, communication: 3, problem_solving: 3, role_fit: 3 };
const slot = {
  jobPostingId: ID,
  startsAt: '2027-01-05T09:00:00Z',
  endsAt: '2027-01-05T10:00:00Z',
  location: 'HQ',
  room: 'A1',
  panelUserIds: [MEMBER],
  chairUserId: MEMBER,
};

// [name, call, service method, a body that fails Zod (or null for GET/DELETE with no body)]
const routes: [string, () => Promise<Response>, { mock: unknown }, unknown][] = [
  [
    'open slots',
    () => openSlots(new Request(`${base}/viva/slots?applicationId=${ID}`), ctx),
    scheduling.bookings.openSlots,
    null,
  ],
  [
    'book',
    () => book(new Request(`${base}/bookings`, json('POST', { applicationId: ID, slotId: ID })), ctx),
    scheduling.bookings.book,
    { slotId: 5 },
  ],
  [
    'reschedule',
    () => reschedule(new Request(`${base}/bookings/${ID}/reschedule`, json('POST', { slotId: ID })), ctx),
    scheduling.bookings.reschedule,
    {},
  ],
  [
    'list slots',
    () => listSlots(new Request(`${base}/staff/viva/slots?jobPostingId=${ID}`), ctx),
    scheduling.slots.list,
    null,
  ],
  [
    'create slot',
    () => createSlot(new Request(`${base}/staff/viva/slots`, json('POST', slot)), ctx),
    scheduling.slots.create,
    { ...slot, startsAt: 'tomorrow' },
  ],
  [
    'remove slot',
    () => removeSlot(new Request(`${base}/staff/viva/slots/${ID}`, json('DELETE')), ctx),
    scheduling.slots.remove,
    null,
  ],
  [
    'remove member',
    () => removeMember(new Request(`${base}/x`, json('DELETE', { newChairId: MEMBER })), ctx),
    scheduling.slots.removeMember,
    null,
  ],
  [
    'read scores',
    () => readScores(new Request(`${base}/staff/bookings/${ID}/scores`), ctx),
    scheduling.scoring.read,
    null,
  ],
  [
    'submit scores',
    () =>
      submitScores(
        new Request(`${base}/x`, json('POST', { ratings, comment: '', recommendation: 'hold' })),
        ctx,
      ),
    scheduling.scoring.submit,
    { ratings, comment: 'x'.repeat(2001), recommendation: 'hold' },
  ],
  [
    'outcome',
    () =>
      outcome(
        new Request(`${base}/x`, json('POST', { outcome: 'selected', reason: 'Strong panel result' })),
        ctx,
      ),
    scheduling.outcome.record,
    { outcome: 'maybe', reason: 'x' },
  ],
  [
    'no-show',
    () => noShow(new Request(`${base}/x`, json('POST')), ctx),
    scheduling.outcome.recordNoShow,
    null,
  ],
  [
    'reopen',
    () => reopen(new Request(`${base}/x`, json('POST', { reason: 'Illness, with a note' })), ctx),
    scheduling.outcome.reopen,
    {},
  ],
  ['mine', () => mine(new Request(`${base}/staff/viva/mine`), ctx), scheduling.views.myVivas, null],
  [
    'brief',
    () => brief(new Request(`${base}/staff/bookings/${ID}/brief`), ctx),
    scheduling.views.brief,
    null,
  ],
];

describe('viva routes', () => {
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

  it.each(routes.filter((r) => r[3] !== null))(
    '%s: invalid body -> 400, service untouched',
    async (name, _c, svcFn, bad) => {
      const m = routes.find((r) => r[0] === name)!;
      const url = `${base}/x`;
      const handlers: Record<string, (r: Request) => Promise<Response>> = {
        book: (r) => book(r, ctx),
        reschedule: (r) => reschedule(r, ctx),
        'create slot': (r) => createSlot(r, ctx),
        'submit scores': (r) => submitScores(r, ctx),
        outcome: (r) => outcome(r, ctx),
        reopen: (r) => reopen(r, ctx),
      };
      void m;
      expect((await handlers[name]!(new Request(url, json('POST', bad)))).status).toBe(400);
      expect(svcFn.mock).toMatchObject({ calls: [] });
    },
  );

  it('create slot turns the ISO strings into dates', async () => {
    await createSlot(new Request(`${base}/x`, json('POST', slot)), ctx);
    expect(scheduling.slots.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ startsAt: new Date(slot.startsAt) }),
    );
  });

  it('both DELETE routes replay by Idempotency-Key like the POSTs', async () => {
    await removeSlot(new Request(`${base}/x`, json('DELETE')), ctx);
    await removeMember(new Request(`${base}/x`, json('DELETE')), ctx);
    expect(idempotent).toHaveBeenCalledTimes(2);
  });

  it('remove member passes the optional new chair, and works without a body', async () => {
    await removeMember(new Request(`${base}/x`, json('DELETE')), ctx);
    expect(scheduling.slots.removeMember).toHaveBeenCalledWith(expect.anything(), {
      slotId: ID,
      memberId: MEMBER,
      newChairId: undefined,
    });
  });

  it('the booking id comes from the path, never the body', async () => {
    await outcome(
      new Request(
        `${base}/x`,
        json('POST', { outcome: 'selected', reason: 'Strong panel result', bookingId: 'evil' }),
      ),
      ctx,
    );
    expect(scheduling.outcome.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ bookingId: ID }),
    );
  });
});
