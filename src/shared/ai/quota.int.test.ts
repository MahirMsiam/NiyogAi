import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fixedClock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { buildAiConfig } from '../../../ai.config';
import { createFakeTransport } from './fake-provider';
import { createGateway } from './gateway';
import { commit, nextReset, reserve } from './quota';
import { aiCalls } from './schema';
import type { AiConfig, ProviderConfig, Purpose } from './types';

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
beforeEach(async () => {
  await t.db.execute(sql`DELETE FROM ai.quota_usage`);
  await t.db.execute(sql`DELETE FROM ai.ai_calls`);
});

const now = new Date('2026-11-27T10:00:00Z');
const provider = (id: string, over: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id,
  baseUrl: 'http://example.test/v1',
  apiKeyEnv: null,
  model: `model-${id}`,
  freeTier: true,
  approvedForRealData: false,
  dailyRequestLimit: 100,
  dailyTokenLimit: 1000,
  resetTz: 'UTC',
  ...over,
});

describe('quota', () => {
  it('evaluation budget stops at 60% of the provider token limit', async () => {
    const p = provider('a');
    expect(await reserve(t.db, p, 'evaluation', 600, now)).not.toBeNull();
    expect(await reserve(t.db, p, 'evaluation', 1, now)).toBeNull();
  });

  it('audio seconds: reserves 120, commits the real duration, stops at 60% of the limit', async () => {
    const p = provider('stt', { dailyAudioSecondsLimit: 400 });
    const r = await reserve(t.db, p, 'evaluation', 0, now, 120);
    await commit(t.db, r!, 0, 30);
    // 60% of 400 is 240: 30 used + 120 fits (150), another 120 would reach 270.
    expect(await reserve(t.db, p, 'evaluation', 0, now, 120)).not.toBeNull();
    expect(await reserve(t.db, p, 'evaluation', 0, now, 120)).toBeNull();
  });

  it('refuses a first reservation that is already over budget', async () => {
    expect(await reserve(t.db, provider('a'), 'evaluation', 601, now)).toBeNull();
  });

  it('commit replaces the estimate with the used tokens', async () => {
    const p = provider('a');
    const r = await reserve(t.db, p, 'evaluation', 600, now);
    await commit(t.db, r!, 100);
    expect(await reserve(t.db, p, 'evaluation', 500, now)).not.toBeNull();
    expect(await reserve(t.db, p, 'evaluation', 1, now)).toBeNull();
  });

  it('never over-reserves under concurrency', async () => {
    const p = provider('a');
    const got = await Promise.all(Array.from({ length: 10 }, () => reserve(t.db, p, 'evaluation', 100, now)));
    expect(got.filter(Boolean)).toHaveLength(6);
  });

  it('reserves for the local provider, which has no daily limits', async () => {
    const dev = buildAiConfig({
      dataClass: 'synthetic',
      appEnv: 'dev',
      keys: {},
      ollamaBaseUrl: 'http://x/v1',
    });
    const ollama = dev.providers.find((x) => x.id === 'ollama')!;
    expect(await reserve(t.db, ollama, 'evaluation', 100, now)).not.toBeNull();
    expect(await reserve(t.db, ollama, 'evaluation', 100, now)).not.toBeNull();
  });

  it('assistant exhaustion does not reduce evaluation budget', async () => {
    const p = provider('a');
    expect(await reserve(t.db, p, 'assistant', 200, now)).not.toBeNull();
    expect(await reserve(t.db, p, 'assistant', 1, now)).toBeNull();
    expect(await reserve(t.db, p, 'evaluation', 600, now)).not.toBeNull();
  });

  it('counts a day in the provider reset time zone', async () => {
    const la = provider('g', { resetTz: 'America/Los_Angeles' });
    const r = await reserve(t.db, la, 'evaluation', 1, new Date('2026-11-27T07:59:00Z'));
    expect(r!.day).toBe('2026-11-26');
    expect(nextReset(la, now).toISOString()).toBe('2026-11-28T08:00:00.000Z');
    expect(nextReset(provider('u'), now).toISOString()).toBe('2026-11-28T00:00:00.000Z');
    // US clocks go forward on 2027-03-14: that LA day is 23 hours long.
    expect(nextReset(la, new Date('2027-03-14T09:00:00Z')).toISOString()).toBe('2027-03-15T07:00:00.000Z');
  });
});

describe('gateway with the database', () => {
  const config = (providers: ProviderConfig[]): AiConfig => {
    const base = buildAiConfig({ dataClass: 'synthetic', appEnv: 'test', keys: {} });
    const ids = providers.map((p) => p.id);
    const routes = Object.fromEntries(Object.keys(base.routes).map((k) => [k, ids])) as Record<
      Purpose,
      string[]
    >;
    return { ...base, providers, routes };
  };
  const complete = (c: AiConfig) =>
    createGateway({
      db: t.db,
      config: c,
      clock: fixedClock(now.toISOString()),
      transport: createFakeTransport(() => '{"ok":true}'),
    }).complete({
      purpose: 'screening.fit',
      prompt: { id: 'screening.fit', version: 1, purpose: 'screening.fit', system: 'JSON.' },
      input: 'x',
      schema: z.object({ ok: z.boolean() }),
      maxTokens: 50,
      correlationId: 'corr-2',
    });

  it('exhausted everywhere returns quota_deferred with retryAt = next reset', async () => {
    const r = await complete(
      config([
        provider('utc', { dailyTokenLimit: 10 }),
        provider('la', { dailyTokenLimit: 10, resetTz: 'America/Los_Angeles' }),
      ]),
    );
    // The earlier of the two resets.
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'quota_deferred', details: { retryAt: new Date('2026-11-28T00:00:00.000Z') } },
    });
    const rows = await t.db.select().from(aiCalls);
    expect(rows.map((x) => x.outcome)).toEqual(['quota_deferred']);
  });

  it('logs the call and returns its id', async () => {
    const r = await complete(config([provider('a')]));
    const [row] = await t.db.select().from(aiCalls);
    expect(r).toMatchObject({ ok: true, value: { aiCallId: row!.id } });
    expect(row).toMatchObject({ provider: 'a', model: 'model-a', outcome: 'ok', promptVersion: '1' });
    expect(row!.inputTokens).toBeGreaterThan(0);
  });
});
