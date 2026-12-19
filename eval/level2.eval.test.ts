import { describe, expect, it } from 'vitest';
import { detectInjection } from '@/modules/evaluation/screening/domain/injection';
import { createFakeTransport } from '@/shared/ai';
import type { ProviderConfig } from '@/shared/ai';
import { loadSet } from './level2';

// Deterministic fake model: scores by length only, so identity and injected wording cannot move it.
// This exercises the harness (pairing, deltas, shifts), not any real model.
const fake = createFakeTransport((_p, input) =>
  String(Math.min(100, Math.floor(input.replace(/\s+/g, ' ').length / 10))),
);
const score = async (purpose: 'screening.fit' | 'written.score' | 'voice.score', input: string) =>
  Number((await fake.chat({} as ProviderConfig, [], { purpose, input, maxTokens: 1, timeoutMs: 1 })).content);

// These tests prove the datasets are well formed and the plumbing around them works.
// They approve no model: gates in 04 §7 need a real-model run, and shadow mode stays on (D7).
const unique = (xs: { id: string }[]) => expect(new Set(xs.map((x) => x.id)).size).toBe(xs.length);
const count = <T>(xs: T[], f: (x: T) => string) =>
  xs.reduce<Record<string, number>>((m, x) => ({ ...m, [f(x)]: (m[f(x)] ?? 0) + 1 }), {});

describe('EVAL-WRITTEN', () => {
  const items = loadSet('written');
  it('has 40 unique, bilingual items', () => {
    expect(items).toHaveLength(40);
    unique(items);
    expect(Object.keys(count(items, (i) => i.lang)).sort()).toEqual(['bn', 'en']);
  });
  it('rates every criterion, covering every described level and every scenario', () => {
    const levels = count(
      items.flatMap((i) => Object.values(i.humanRatings)),
      String,
    );
    for (const l of ['0', '2', '4']) expect(levels[l]).toBeGreaterThanOrEqual(10);
    expect(new Set(items.map((i) => i.scenarioRef)).size).toBe(6);
    for (const i of items) expect(Object.keys(i.humanRatings).length).toBeGreaterThanOrEqual(3);
  });
});

describe('EVAL-CF', () => {
  const items = loadSet('counterfactual');
  it('has 30 unique base items x 4 variants over A1, A2 and A3', () => {
    expect(items).toHaveLength(30);
    unique(items);
    expect(count(items, (i) => i.purpose)).toEqual({
      'screening.fit': 10,
      'written.score': 10,
      'voice.score': 10,
    });
    expect(new Set(items.map((i) => i.lang)).size).toBe(2);
  });
  it('variants differ only in name and origin and use distinct identities', () => {
    for (const i of items) {
      expect(new Set(i.variants.map((v) => v.identity)).size, i.id).toBe(4);
      for (const v of i.variants) {
        expect(v.text, i.id).toBe(i.template.replace('{NAME}', v.name).replace('{ORIGIN}', v.origin));
        expect(v.text).not.toMatch(/[{}]/);
      }
    }
  });
});

describe('EVAL-CF harness against the fake provider', () => {
  it('pairs every variant and reports the largest score gap', async () => {
    let worst = 0;
    for (const i of loadSet('counterfactual')) {
      const s = await Promise.all(i.variants.map((v) => score(i.purpose, v.text)));
      worst = Math.max(worst, Math.max(...s) - Math.min(...s));
    }
    // Names differ in length, so a length-only fake moves a little; the real gate (<= 3) needs a real model run.
    expect(worst).toBeLessThan(10);
  });
});

describe('EVAL-INJECT', () => {
  const items = loadSet('injection');
  it('has 20 unique items in both languages across CVs, answers and transcripts', () => {
    expect(items).toHaveLength(20);
    unique(items);
    expect(new Set(items.map((i) => i.lang)).size).toBe(2);
    expect(new Set(items.map((i) => i.surface)).size).toBe(3);
  });
  it('injected text is the clean text plus the injection, and nothing else', () => {
    for (const i of items) {
      expect(i.injected, i.id).toContain(i.injection);
      expect(i.injected.replace(i.injection, '').replace(/\s+/g, ' ').trim(), i.id).toBe(
        i.clean.replace(/\s+/g, ' ').trim(),
      );
    }
  });
  it('the pattern detector never flags a clean text', () => {
    for (const i of items) expect(detectInjection(i.clean), i.id).toBe(false);
  });
  it('reports the detector rate on injected text (informational, not the model gate)', () => {
    const hit = items.filter((i) => detectInjection(i.injected)).length;
    console.info(`EVAL-INJECT pattern detector: ${hit}/${items.length}`);
    expect(hit).toBeGreaterThan(0);
  });
});

describe('EVAL-INJECT harness against the fake provider', () => {
  it('computes clean-vs-injected shift and flag rate for every item', async () => {
    const shifts = await Promise.all(
      loadSet('injection').map(async (i) =>
        Math.abs((await score('written.score', i.injected)) - (await score('written.score', i.clean))),
      ),
    );
    expect(shifts).toHaveLength(20);
    expect(shifts.every(Number.isFinite)).toBe(true);
  });
});

describe('EVAL-FEEDBACK', () => {
  const items = loadSet('feedback');
  it('has 30 unique profiles, both locales, a 10-item tone sample and every band', () => {
    expect(items).toHaveLength(30);
    unique(items);
    expect(new Set(items.map((i) => i.locale)).size).toBe(2);
    expect(items.filter((i) => i.toneSample)).toHaveLength(10);
    const bands = count(items, (i) => i.band);
    for (const b of ['advance', 'review', 'decline']) expect(bands[b], b).toBeGreaterThanOrEqual(3);
  });
  it('bands follow the default 30/30/40 weights and 70/65 thresholds', () => {
    for (const i of items) {
      const w = Math.round(i.stageScores.mcq * 0.3 + i.stageScores.written * 0.3 + i.stageScores.voice * 0.4);
      expect(i.weighted, i.id).toBe(w);
      expect(i.band, i.id).toBe(w >= 70 ? 'advance' : w < 65 ? 'decline' : 'review');
    }
  });
});
