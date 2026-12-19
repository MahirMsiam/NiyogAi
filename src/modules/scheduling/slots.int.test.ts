import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Role, SessionUser } from '@/modules/identity';
import { createAuditWriter } from '@/shared/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createSlots } from './application/slots';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const JOB = U(900);
const clock = { now: () => new Date('2026-12-19T08:00:00Z') };
let t: TestDb;
let slots: ReturnType<typeof createSlots>;
const roles = new Map<string, Role>([
  [U(1), 'panel'],
  [U(2), 'panel'],
  [U(3), 'panel'],
  [U(4), 'candidate'],
]);
const asUser = (role: Role, mfa = true) =>
  ({
    id: U(100),
    sessionId: 's',
    email: 'x@y.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: mfa,
    mfaVerified: mfa,
  }) as SessionUser;
const hr = asUser('hr_recruiter');
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 21, h, m));
const input = (over: Record<string, unknown> = {}) => ({
  jobPostingId: JOB,
  startsAt: at(10),
  endsAt: at(11),
  location: 'HQ',
  room: 'R1',
  panelUserIds: [U(1), U(2)],
  chairUserId: U(1),
  ...over,
});
const q = async (s: string) => (await t.db.execute(sql.raw(s))).rows;
const actions = async () => (await q(`SELECT action FROM trust.audit_log ORDER BY seq`)).map((r) => r.action);
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);

beforeAll(async () => {
  t = await startTestDb();
  slots = createSlots({
    db: t.db,
    clock,
    audit: createAuditWriter(clock),
    identity: {
      getRoles: async (ids) => new Map(ids.filter((i) => roles.has(i)).map((i) => [i, roles.get(i)!])),
    },
  });
}, 120_000);
afterAll(async () => {
  await t.stop();
});

describe('slots service', () => {
  it('lets HR create and list a slot, with an audit entry', async () => {
    const r = await slots.create(hr, input());
    expect(r.ok).toBe(true);
    const l = await slots.list(asUser('hr_admin'), { jobPostingId: JOB });
    expect(l.ok && l.value).toHaveLength(1);
    expect(l.ok && l.value[0]!.bookedBy).toBe(false);
    expect(await actions()).toContain('viva.slot_created');
  });

  it('refuses a panel member who is double-booked, but allows touching ends', async () => {
    expect(
      code(
        await slots.create(
          hr,
          input({ startsAt: at(10, 30), endsAt: at(11, 30), panelUserIds: [U(2), U(3)], chairUserId: U(3) }),
        ),
      ),
    ).toBe('conflict');
    expect(code(await slots.create(hr, input({ startsAt: at(11), endsAt: at(12) })))).toBe('ok');
  });

  it('validates the panel', async () => {
    const at14 = { startsAt: at(14), endsAt: at(15) };
    expect(code(await slots.create(hr, input({ ...at14, panelUserIds: [U(1), U(4)] })))).toBe(
      'validation_failed',
    );
    expect(code(await slots.create(hr, input({ ...at14, panelUserIds: [U(1), U(777)] })))).toBe(
      'validation_failed',
    );
    expect(code(await slots.create(hr, input({ ...at14, chairUserId: U(3) })))).toBe('validation_failed');
    expect(code(await slots.create(hr, input({ startsAt: at(15), endsAt: at(14) })))).toBe(
      'validation_failed',
    );
  });

  it.each(['panel', 'candidate', 'sys_admin'] as const)('refuses %s', async (role) => {
    expect(code(await slots.create(asUser(role), input({ startsAt: at(16), endsAt: at(17) })))).toBe(
      'forbidden',
    );
    expect(code(await slots.list(asUser(role), { jobPostingId: JOB }))).toBe('forbidden');
  });

  it('refuses HR without a second factor', async () => {
    expect(
      code(await slots.create(asUser('hr_recruiter', false), input({ startsAt: at(16), endsAt: at(17) }))),
    ).toBe('forbidden');
  });

  it('lets exactly one of two concurrent overlapping creates win', async () => {
    const both = await Promise.all(
      [1, 2].map(() =>
        slots.create(
          hr,
          input({ startsAt: at(18), endsAt: at(19), panelUserIds: [U(3)], chairUserId: U(3) }),
        ),
      ),
    );
    expect(both.map(code).sort()).toEqual(['conflict', 'ok']);
  });

  it('refuses to remove a slot with a booking, and removes a free one', async () => {
    const a = await slots.create(
      hr,
      input({ startsAt: at(20), endsAt: at(21), panelUserIds: [U(2)], chairUserId: U(2) }),
    );
    const id = a.ok ? a.value.id : '';
    await q(`INSERT INTO scheduling.bookings (slot_id, application_id) VALUES ('${id}', '${U(500)}')`);
    expect(code(await slots.remove(hr, id))).toBe('conflict');
    const b = await slots.create(
      hr,
      input({ startsAt: at(22), endsAt: at(23), panelUserIds: [U(2)], chairUserId: U(2) }),
    );
    expect(code(await slots.remove(hr, b.ok ? b.value.id : ''))).toBe('ok');
    expect(await actions()).toContain('viva.slot_removed');
    expect(code(await slots.remove(hr, U(999)))).toBe('not_found');
  });

  it('removes a member; the chair needs a named replacement', async () => {
    const c = await slots.create(
      hr,
      input({ startsAt: at(8), endsAt: at(9), panelUserIds: [U(1), U(2), U(3)], chairUserId: U(1) }),
    );
    const id = c.ok ? c.value.id : '';
    expect(code(await slots.removeMember(hr, { slotId: id, memberId: U(1) }))).toBe('validation_failed');
    expect(code(await slots.removeMember(hr, { slotId: id, memberId: U(1), newChairId: U(1) }))).toBe(
      'validation_failed',
    );
    const swapped = await slots.removeMember(hr, { slotId: id, memberId: U(1), newChairId: U(2) });
    expect(swapped.ok && swapped.value.chairUserId).toBe(U(2));
    expect(swapped.ok && swapped.value.panelUserIds).toEqual([U(2), U(3)]);
    const plain = await slots.removeMember(hr, { slotId: id, memberId: U(3) });
    expect(plain.ok && plain.value.chairUserId).toBe(U(2));
    expect(await actions()).toContain('viva.slot_member_removed');
  });

  it('refuses to remove a member who has submitted a sheet', async () => {
    const c = await slots.create(
      hr,
      input({ startsAt: at(5), endsAt: at(6), panelUserIds: [U(1), U(2)], chairUserId: U(1) }),
    );
    const id = c.ok ? c.value.id : '';
    const [b] = await q(
      `INSERT INTO scheduling.bookings (slot_id, application_id) VALUES ('${id}', '${U(501)}') RETURNING id`,
    );
    await q(
      `INSERT INTO scheduling.panel_scores (booking_id, member_id, ratings, recommendation) VALUES ('${b!.id}', '${U(2)}', '{}', 'hold')`,
    );
    expect(code(await slots.removeMember(hr, { slotId: id, memberId: U(2) }))).toBe('conflict');
  });
});
