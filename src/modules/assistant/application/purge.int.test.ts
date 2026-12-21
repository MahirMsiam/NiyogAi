import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotencyKeys } from '@/shared/http/schema';
import { newId } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../../tests/helpers/db';
import {
  conversations,
  messages,
  practiceAnswers,
  practiceSessions,
  usageCounters,
} from '../infrastructure/schema';
import { createPurge } from './purge';

let t: TestDb;
const NOW = new Date('2026-12-21T06:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(() => t?.stop());

describe('assistant.purge', () => {
  it('removes old counters and replays of every route older than a day, and keeps the rest', async () => {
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
        row('POST /api/v1/staff/jobs fresh', 23),
      ]);
    await createPurge({ db: t.db, clock: { now: () => NOW } }).purgeExpired();
    const counters = await t.db.select().from(usageCounters);
    expect(counters.map((c) => c.key)).toEqual(['fresh']);
    const kept = await t.db.select().from(idempotencyKeys).where(eq(idempotencyKeys.userId, user));
    expect(kept.map((k) => k.key).sort()).toEqual([
      'POST /api/v1/assistant/messages fresh',
      'POST /api/v1/staff/jobs fresh',
    ]);
  });

  it('removes practice sessions after 30 days and leftover transcripts after a day', async () => {
    const user = newId();
    const mk = async (days: number) =>
      (
        await t.db
          .insert(practiceSessions)
          .values({
            userId: user,
            family: 'field-counsellor',
            questionIds: [newId()],
            createdAt: ago(days * 24),
          })
          .returning({ id: practiceSessions.id })
      )[0]!.id;
    const [old, fresh] = [await mk(31), await mk(2)];
    await t.db.insert(practiceAnswers).values([
      { sessionId: old, questionId: newId(), transcript: 'x', createdAt: ago(31 * 24) },
      { sessionId: fresh, questionId: newId(), transcript: 'stale', createdAt: ago(25) },
      { sessionId: fresh, questionId: newId(), transcript: 'recent', createdAt: ago(1) },
    ]);
    await createPurge({ db: t.db, clock: { now: () => NOW } }).purgeExpired();
    expect((await t.db.select().from(practiceSessions)).map((s) => s.id)).toEqual([fresh]);
    expect((await t.db.select().from(practiceAnswers)).map((a) => a.transcript)).toEqual(['recent']);
  });

  it('removes chat turns and conversations older than 30 days and keeps fresh ones', async () => {
    const user = newId();
    const [oldC, liveC] = await t.db
      .insert(conversations)
      .values([
        { userId: user, mode: 'candidate', createdAt: ago(24 * 40), lastAt: ago(24 * 31) },
        { userId: user, mode: 'employee', createdAt: ago(24 * 40), lastAt: ago(1) },
      ])
      .returning({ id: conversations.id });
    const turn = (conversationId: string, days: number, content: string) => ({
      conversationId,
      role: 'user',
      content,
      createdAt: ago(24 * days),
    });
    await t.db
      .insert(messages)
      .values([
        turn(oldC!.id, 31, 'old in old'),
        turn(liveC!.id, 31, 'old in live'),
        turn(liveC!.id, 29, 'fresh in live'),
      ]);
    await createPurge({ db: t.db, clock: { now: () => NOW } }).purgeExpired();
    expect((await t.db.select().from(conversations)).map((c) => c.id)).toEqual([liveC!.id]);
    expect((await t.db.select().from(messages)).map((m) => m.content)).toEqual(['fresh in live']);
  });
});
