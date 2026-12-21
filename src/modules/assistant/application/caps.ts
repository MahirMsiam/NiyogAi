import { sql } from 'drizzle-orm';
import { isIPv4, isIPv6 } from 'node:net';
import type { Db } from '@/shared/db/client';

export type CapKind = 'chat' | 'practice';
/** Which slots to charge. `pub` is the shared public-chat slot. A slot is charged only when it has a cap. */
export type CapWho = { kind: CapKind; userId?: string; ip?: string; pub?: boolean };
export type CapLimits = { user?: number; ip?: number; pub?: number; global: number };

/** The calendar date in Asia/Dhaka (UTC+6, no daylight saving). */
export const dhakaDay = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

/** IPv4 as is; IPv6 by its /64 prefix, so one household or carrier block cannot take many slots. */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (isIPv4(ip) || !isIPv6(ip)) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const groups =
    tail === undefined
      ? first
      : [...first, ...Array<string>(8 - first.length - last.length).fill('0'), ...last];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

type Slot = { scope: 'user' | 'ip' | 'public' | 'global'; key: string; cap: number };

class Refused extends Error {}

function slotsFor(who: CapWho, caps: CapLimits): Slot[] {
  const slots: Slot[] = [];
  if (who.userId !== undefined && caps.user !== undefined)
    slots.push({ scope: 'user', key: who.userId, cap: caps.user });
  if (who.ip !== undefined && caps.ip !== undefined)
    slots.push({ scope: 'ip', key: ipKey(who.ip), cap: caps.ip });
  if (who.pub && caps.pub !== undefined) slots.push({ scope: 'public', key: '*', cap: caps.pub });
  slots.push({ scope: 'global', key: '*', cap: caps.global });
  return slots;
}

/**
 * Daily caps for the assistant and practice (design D7). Every slot is one conditional upsert, so
 * concurrent callers cannot pass a cap; the slots are taken in one transaction in a fixed order and a
 * refusal rolls all of them back. The transaction commits before `take` returns, so callers run the
 * slow model call afterwards with no lock held.
 */
export function createCaps(db: Db) {
  return {
    /** Gives back the slots a `take` charged, when no model answer was produced. Never goes below 0. */
    async release(who: CapWho, caps: CapLimits, now: Date): Promise<void> {
      const day = dhakaDay(now);
      await db.transaction(async (tx) => {
        for (const s of slotsFor(who, caps))
          await tx.execute(sql`
            UPDATE assistant.usage_counters SET n = n - 1
            WHERE scope = ${s.scope} AND key = ${s.key} AND day = ${day}::date AND kind = ${who.kind} AND n > 0`);
      });
    },
    async take(who: CapWho, caps: CapLimits, now: Date): Promise<boolean> {
      const slots = slotsFor(who, caps);
      const day = dhakaDay(now);
      try {
        await db.transaction(async (tx) => {
          for (const s of slots) {
            // The SELECT ... WHERE cap > 0 keeps the first INSERT from admitting at a cap of 0.
            const rows = await tx.execute(sql`
              INSERT INTO assistant.usage_counters (scope, key, day, kind, n)
              SELECT ${s.scope}, ${s.key}, ${day}::date, ${who.kind}, 1 WHERE ${s.cap}::int > 0
              ON CONFLICT (scope, key, day, kind)
              DO UPDATE SET n = usage_counters.n + 1 WHERE usage_counters.n < ${s.cap}::int
              RETURNING n`);
            if (rows.rows.length === 0) throw new Refused();
          }
        });
        return true;
      } catch (e) {
        if (e instanceof Refused) return false;
        throw e;
      }
    },
  };
}
export type Caps = ReturnType<typeof createCaps>;
