import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { quotaUsage } from './schema';
import { BUDGET_SHARES, type BudgetClass, type ProviderConfig } from './types';

export type Reservation = {
  providerId: string;
  day: string;
  budgetClass: BudgetClass;
  estTokens: number;
  estAudioSeconds?: number;
};

function wallClock(tz: string, at: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
    seconds: Number(get('hour')) * 3600 + Number(get('minute')) * 60 + Number(get('second')),
  };
}

/** The next midnight in the provider's reset time zone. */
export function nextReset(p: ProviderConfig, now: Date): Date {
  const whole = Math.floor(now.getTime() / 1000) * 1000;
  const guess = new Date(whole + (86_400 - wallClock(p.resetTz, now).seconds) * 1000);
  // A clock change that day leaves the guess at 23:00 or 01:00.
  const { hour } = wallClock(p.resetTz, guess);
  const shift = hour === 0 ? 0 : hour > 12 ? 24 - hour : -hour;
  return new Date(guess.getTime() + shift * 3_600_000);
}

/**
 * Takes one request and `estTokens` from the class's share of the provider's day, in one statement
 * so that concurrent workers cannot overshoot. Returns null when the share is used up.
 */
const INT_MAX = 2_147_483_647;

export async function reserve(
  db: Db,
  p: ProviderConfig,
  budgetClass: BudgetClass,
  estTokens: number,
  now: Date,
  estAudioSeconds = 0,
): Promise<Reservation | null> {
  const maxRequests = Math.floor(p.dailyRequestLimit * BUDGET_SHARES[budgetClass]);
  const maxTokens = Math.floor(p.dailyTokenLimit * BUDGET_SHARES[budgetClass]);
  const maxAudio = Math.floor(
    // Capped at the column's integer range: the bound is a query parameter.
    Math.min(p.dailyAudioSecondsLimit ?? INT_MAX, INT_MAX) * BUDGET_SHARES[budgetClass],
  );
  // The upsert's condition only guards an existing row.
  if (maxRequests < 1 || estTokens > maxTokens || estAudioSeconds > maxAudio) return null;
  const { day } = wallClock(p.resetTz, now);
  const rows = await db
    .insert(quotaUsage)
    .values({
      providerId: p.id,
      day,
      budgetClass,
      requests: 1,
      tokens: estTokens,
      audioSeconds: estAudioSeconds,
    })
    .onConflictDoUpdate({
      target: [quotaUsage.providerId, quotaUsage.day, quotaUsage.budgetClass],
      set: {
        requests: sql`${quotaUsage.requests} + 1`,
        tokens: sql`${quotaUsage.tokens} + ${estTokens}`,
        audioSeconds: sql`${quotaUsage.audioSeconds} + ${estAudioSeconds}`,
      },
      setWhere: sql`${quotaUsage.requests} < ${maxRequests} AND ${quotaUsage.tokens} + ${estTokens} <= ${maxTokens} AND ${quotaUsage.audioSeconds} + ${estAudioSeconds} <= ${maxAudio}`,
    })
    .returning({ requests: quotaUsage.requests });
  return rows.length ? { providerId: p.id, day, budgetClass, estTokens, estAudioSeconds } : null;
}

/** Replaces the estimate with what the call really used. */
export async function commit(
  db: Db,
  r: Reservation,
  usedTokens: number,
  usedAudioSeconds = r.estAudioSeconds ?? 0,
): Promise<void> {
  await db
    .update(quotaUsage)
    .set({
      tokens: sql`greatest(0, ${quotaUsage.tokens} + ${usedTokens - r.estTokens})`,
      audioSeconds: sql`greatest(0, ${quotaUsage.audioSeconds} + ${usedAudioSeconds - (r.estAudioSeconds ?? 0)})`,
    })
    .where(
      and(
        eq(quotaUsage.providerId, r.providerId),
        eq(quotaUsage.day, r.day),
        eq(quotaUsage.budgetClass, r.budgetClass),
      ),
    );
}
