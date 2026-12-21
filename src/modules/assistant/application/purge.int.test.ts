import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotencyKeys } from '@/shared/http/schema';
import { newId } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../../tests/helpers/db';
import { usageCounters } from '../infrastructure/schema';
import { createPurge } from './purge';

let t: TestDb;
const NOW = new Date('2026-12-21T06:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(() => t?.stop());

describe('assistant.purge', () => {
  it('removes old counters and old assistant or practice replays, and keeps the rest', async () => {
    const user = newId();
    await t.db.insert(usageCounters).values([
      { scope: 'user', key: 'old', day: '2026-12-13', kind: 'chat', n: 3 },
      { scope: 'user', key: 'fresh', day: '2026-12-15', kind: 'chat', n: 3 },
    ]);
    const row = (key: string, hours: number) => ({
      userId: user,
      key,
      status: 200,
      body: '{}',
      createdAt: ago(hours),
    });
    await t.db
      .insert(idempotencyKeys)
      .values([
        row('POST /api/v1/assistant/messages old', 25),
        row('POST /api/v1/practice/sessions old', 25),
        row('POST /api/v1/assistant/messages fresh', 23),
        row('POST /api/v1/staff/jobs old', 25),
      ]);
    await createPurge({ db: t.db, clock: { now: () => NOW } }).purgeExpired();
    const counters = await t.db.select().from(usageCounters);
    expect(counters.map((c) => c.key)).toEqual(['fresh']);
    const kept = await t.db.select().from(idempotencyKeys).where(eq(idempotencyKeys.userId, user));
    expect(kept.map((k) => k.key).sort()).toEqual([
      'POST /api/v1/assistant/messages fresh',
      'POST /api/v1/staff/jobs old',
    ]);
  });
});
