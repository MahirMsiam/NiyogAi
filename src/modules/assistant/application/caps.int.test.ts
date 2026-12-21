import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../../../tests/helpers/db';
import { usageCounters } from '../infrastructure/schema';
import { createCaps, dhakaDay, ipKey } from './caps';

let t: TestDb;
const at = (iso: string) => new Date(iso);
const NOON = at('2026-12-21T06:00:00Z');
const n = async (scope: string, key: string, day: string, kind = 'chat') =>
  (
    await t.db
      .select()
      .from(usageCounters)
      .where(
        and(
          eq(usageCounters.scope, scope),
          eq(usageCounters.key, key),
          eq(usageCounters.day, day),
          eq(usageCounters.kind, kind),
        ),
      )
  )[0]?.n;

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(() => t?.stop());

describe('dhakaDay and ipKey', () => {
  it('rolls the day at 00:00 Asia/Dhaka', () => {
    expect(dhakaDay(at('2026-12-21T17:59:59Z'))).toBe('2026-12-21');
    expect(dhakaDay(at('2026-12-21T18:00:00Z'))).toBe('2026-12-22');
  });
  it('keys IPv6 by its /64 and IPv4 as is', () => {
    expect(ipKey('203.0.113.9')).toBe('203.0.113.9');
    expect(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:DB8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });
});

describe('caps.take', () => {
  const caps = { user: 20, global: 1000 };

  it('admits exactly the cap out of 25 simultaneous takes', async () => {
    const c = createCaps(t.db);
    const out = await Promise.all(
      Array.from({ length: 25 }, () => c.take({ kind: 'chat', userId: 'race' }, caps, NOON)),
    );
    expect(out.filter(Boolean)).toHaveLength(20);
    expect(await n('user', 'race', '2026-12-21')).toBe(20);
  });

  it('refuses at a cap of 0 and leaves no row', async () => {
    const c = createCaps(t.db);
    expect(await c.take({ kind: 'practice', userId: 'zero' }, { user: 0, global: 5 }, NOON)).toBe(false);
    expect(await n('user', 'zero', '2026-12-21', 'practice')).toBeUndefined();
    expect(await n('global', '*', '2026-12-21', 'practice')).toBeUndefined();
  });

  it('release gives back every slot a take charged and never goes below 0', async () => {
    const c = createCaps(t.db);
    const who = { kind: 'chat', userId: 'rel' } as const;
    const lim = { user: 2, global: 1000 };
    const before = await n('global', '*', '2026-12-21');
    expect(await c.take(who, lim, NOON)).toBe(true);
    await c.release(who, lim, NOON);
    expect(await n('user', 'rel', '2026-12-21')).toBe(0);
    expect(await n('global', '*', '2026-12-21')).toBe(before);
    await c.release(who, lim, NOON);
    expect(await n('user', 'rel', '2026-12-21')).toBe(0);
  });

  const DAY25 = at('2026-12-25T06:00:00Z'); // its own day: the global slot is shared by every test
  it('releases the other slots when one is refused', async () => {
    const c = createCaps(t.db);
    const who = { kind: 'chat', ip: '198.51.100.1', pub: true } as const;
    const limits = { ip: 1, pub: 5, global: 5 };
    expect(await c.take(who, limits, DAY25)).toBe(true);
    expect(await c.take(who, limits, DAY25)).toBe(false);
    expect(await n('ip', '198.51.100.1', '2026-12-25')).toBe(1);
    expect(await n('public', '*', '2026-12-25')).toBe(1);
    expect(await n('global', '*', '2026-12-25')).toBe(1);
    // A full global slot refuses and does not charge the user slot taken before it.
    expect(await c.take({ kind: 'chat', userId: 'u2' }, { user: 5, global: 1 }, DAY25)).toBe(false);
    expect(await n('user', 'u2', '2026-12-25')).toBeUndefined();
  });

  it('starts a new count on the next Dhaka day', async () => {
    const c = createCaps(t.db);
    const one = { user: 1, global: 100 };
    expect(await c.take({ kind: 'chat', userId: 'roll' }, one, at('2026-12-21T17:59:59Z'))).toBe(true);
    expect(await c.take({ kind: 'chat', userId: 'roll' }, one, at('2026-12-21T17:59:59Z'))).toBe(false);
    expect(await c.take({ kind: 'chat', userId: 'roll' }, one, at('2026-12-21T18:00:00Z'))).toBe(true);
  });

  it('counts two addresses in one IPv6 /64 as one', async () => {
    const c = createCaps(t.db);
    const one = { ip: 1, global: 100 };
    expect(await c.take({ kind: 'chat', ip: '2001:db8:9:9::1' }, one, NOON)).toBe(true);
    expect(await c.take({ kind: 'chat', ip: '2001:db8:9:9:ffff::2' }, one, NOON)).toBe(false);
  });
});
