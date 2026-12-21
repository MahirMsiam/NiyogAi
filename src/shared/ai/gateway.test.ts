import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '@/shared/kernel';
import { buildAiConfig } from '../../../ai.config';
import { validateAiConfig } from './config';
import { createFakeTransport } from './fake-provider';
import { createGatewayWithStore, type AiCallRecord, type AiStore } from './gateway';
import type { AiConfig, ProviderConfig } from './types';

const provider = (id: string, over: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id,
  baseUrl: 'http://example.test/v1',
  apiKeyEnv: null,
  model: `model-${id}`,
  freeTier: true,
  approvedForRealData: false,
  dailyRequestLimit: 1000,
  dailyTokenLimit: 200_000,
  resetTz: 'UTC',
  ...over,
});

const aiConfig = (ids: string[]): AiConfig => ({
  ...buildAiConfig({ dataClass: 'synthetic', appEnv: 'test', keys: {} }),
  providers: ids.map((id) => provider(id)),
  routes: {
    'screening.fit': ids,
    'written.score': ids,
    'voice.score': ids,
    'feedback.write': ids,
    'assistant.chat': ids,
    'practice.feedback': ids,
    'eval.run': ids,
  },
});

function memoryStore() {
  const calls: AiCallRecord[] = [];
  const store: AiStore = {
    reserve: async (p, budgetClass, estTokens) => ({
      providerId: p.id,
      day: '2026-11-27',
      budgetClass,
      estTokens,
    }),
    commit: async () => {},
    log: async (call) => {
      calls.push(call);
      return `call-${calls.length}`;
    },
  };
  return { store, calls };
}

function setup(script: (model: string) => string, ids = ['a']) {
  let now = Date.parse('2026-11-27T10:00:00Z');
  const clock: Clock = { now: () => new Date(now) };
  const { store, calls } = memoryStore();
  const transport = createFakeTransport((_purpose, _input, p) => script(p.model));
  const gateway = createGatewayWithStore({ store, config: aiConfig(ids), clock, transport });
  const run = () =>
    gateway.complete({
      purpose: 'screening.fit',
      prompt: { id: 'screening.fit', version: 1, purpose: 'screening.fit', system: 'Reply in JSON.' },
      input: 'the input',
      schema: z.object({ score: z.number() }),
      maxTokens: 100,
      correlationId: 'corr-1',
    });
  return { run, calls, advance: (ms: number) => (now += ms) };
}

const down = () => {
  throw new Error('boom');
};

describe('AI gateway (UNIT-AI)', () => {
  it('valid JSON on first try returns value and logs one call', async () => {
    const { run, calls } = setup(() => '{"score":3}');
    const r = await run();
    expect(r).toMatchObject({
      ok: true,
      value: { value: { score: 3 }, aiCallId: 'call-1', provider: 'a', model: 'model-a', promptVersion: '1' },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ outcome: 'ok', purpose: 'screening.fit', correlationId: 'corr-1' });
    expect(calls[0]!.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(calls[0])).not.toContain('the input');
  });

  it('invalid JSON then valid after repair succeeds with two calls', async () => {
    const replies = ['not json', '{"score":2}'];
    const { run, calls } = setup(() => replies.shift()!);
    expect(await run()).toMatchObject({ ok: true, value: { value: { score: 2 } } });
    expect(calls.map((c) => c.outcome)).toEqual(['invalid_output', 'ok']);
  });

  it('invalid twice returns invalid_output without trying another provider', async () => {
    const { run, calls } = setup(() => '{"score":"high"}', ['a', 'b']);
    const r = await run();
    expect(r).toMatchObject({ ok: false, error: { code: 'conflict', details: { kind: 'invalid_output' } } });
    expect(calls.map((c) => c.provider)).toEqual(['a', 'a']);
  });

  it('first provider fails 3 times then falls back to second', async () => {
    const tried: string[] = [];
    const { run } = setup(
      (model) => {
        tried.push(model);
        return model === 'model-a' ? down() : '{"score":1}';
      },
      ['a', 'b'],
    );
    for (let i = 0; i < 4; i++) expect(await run()).toMatchObject({ ok: true, value: { provider: 'b' } });
    expect(tried.filter((m) => m === 'model-a')).toHaveLength(3);
  });

  it('unhealthy provider is skipped for 60 s', async () => {
    let attempts = 0;
    const { run, advance } = setup(() => {
      attempts++;
      return down();
    });
    for (let i = 0; i < 3; i++) await run();
    advance(59_000);
    expect(await run()).toMatchObject({ ok: false, error: { details: { kind: 'all_providers_exhausted' } } });
    expect(attempts).toBe(3);
    advance(1_000);
    await run();
    expect(attempts).toBe(4);
  });

  it('reports a timeout as timeout', async () => {
    const { run, calls } = setup(() => {
      throw Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' });
    });
    expect(await run()).toMatchObject({ ok: false, error: { details: { kind: 'timeout' } } });
    expect(calls[0]!.outcome).toBe('timeout');
  });
});

describe('AI config', () => {
  const keys = { GROQ_API_KEY: 'g', GEMINI_API_KEY: 'm' };

  it('real data class with a free-tier provider is rejected at config validation', () => {
    const c = buildAiConfig({ dataClass: 'real', appEnv: 'demo', keys });
    expect(validateAiConfig(c, 'real')).toMatchObject({ ok: false, error: { code: 'validation_failed' } });
  });

  it('rejects real data for an unapproved provider even when it is not routed', () => {
    const approved = provider('ok', { freeTier: false, approvedForRealData: true });
    const base = aiConfig(['ok']);
    const c: AiConfig = { ...base, dataClass: 'real', providers: [approved] };
    expect(validateAiConfig(c, 'real').ok).toBe(true);
    const extra: AiConfig = { ...c, providers: [approved, provider('spare', { freeTier: false })] };
    expect(validateAiConfig(extra, 'real').ok).toBe(false);
  });

  it('rejects a route naming an unknown provider', () => {
    const c = aiConfig(['a']);
    expect(validateAiConfig({ ...c, providers: [] }, 'synthetic').ok).toBe(false);
  });

  it('routes only providers that have a key, and Ollama only in dev when its URL is set', () => {
    const none = buildAiConfig({ dataClass: 'synthetic', appEnv: 'demo', keys: {} });
    expect(none.routes['screening.fit']).toEqual([]);
    const base = { dataClass: 'synthetic', appEnv: 'dev', keys: { GEMINI_API_KEY: 'm' } } as const;
    expect(buildAiConfig(base).routes['screening.fit']).toEqual(['gemini-flash-lite']); // opt-in only
    const dev = buildAiConfig({ ...base, ollamaBaseUrl: 'http://localhost:11434/v1' });
    expect(dev.routes['screening.fit']).toEqual(['gemini-flash-lite', 'ollama']);
    expect(validateAiConfig(dev, 'synthetic').ok).toBe(true);
  });

  it('routes every provider when the fake transport is on, even with no keys', () => {
    const fake = buildAiConfig({ dataClass: 'synthetic', appEnv: 'test', keys: {}, fake: true });
    expect(fake.routes['screening.fit'].length).toBe(fake.providers.length);
    expect(validateAiConfig(fake, 'synthetic').ok).toBe(true);
  });

  it('keeps scoring purposes in shadow mode by default', () => {
    expect(aiConfig(['a']).shadow).toEqual({
      'screening.fit': true,
      'written.score': true,
      'voice.score': true,
    });
  });
});
