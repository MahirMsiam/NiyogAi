import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import bn from '../../../../../messages/bn.json';
import en from '../../../../../messages/en.json';
import { pauseWhy, stagesPausedTwice } from './_pause-why';

type T = Parameters<typeof pauseWhy>[0];
const t = createTranslator({ locale: 'en', messages: en, namespace: 'staff.pauses' }) as unknown as T;
const b = createTranslator({ locale: 'bn', messages: bn, namespace: 'staff.pauses' }) as unknown as T;
const impact = (metric: unknown) => ({ reason: 'adverse_impact' as const, metric });
const audit = (metric: unknown) => ({ reason: 'audit_agreement' as const, metric });

describe('pauseWhy', () => {
  it.each([
    ['gender', 'gender'],
    ['division', 'home division'],
    ['university_type', 'university type'],
  ])('adverse_impact names %s, the ratio and the limit', (dimension, label) => {
    expect(pauseWhy(t, impact({ dimension, ratio: 0.7, limit: 0.8 }))).toBe(
      `Fairness monitor: gap by ${label}, ratio 0.7, limit 0.8`,
    );
  });

  it('audit_agreement gives agreeing of samples and the 85% limit', () => {
    expect(pauseWhy(t, audit({ samples: 20, agreeing: 16, agreement: 0.8 }))).toBe(
      'Audit agreement too low: 16 of 20 reviews agreed, limit 85%',
    );
  });

  it('writes Bangla digits in bn', () => {
    expect(pauseWhy(b, impact({ dimension: 'gender', ratio: 0.7, limit: 0.8 }))).toContain('০.৭');
    expect(pauseWhy(b, audit({ samples: 20, agreeing: 16 }))).toContain('১৬');
  });

  it.each([
    null,
    'x',
    {},
    { dimension: 'religion', ratio: 0.7, limit: 0.8 },
    { dimension: 'gender', ratio: '0.7', limit: 0.8 },
    { dimension: 'gender', ratio: NaN, limit: 0.8 },
    { samples: 20, agreeing: 16 },
  ])('falls back to the cause label for %j', (metric) => {
    expect(pauseWhy(t, impact(metric))).toBe('Fairness monitor');
  });

  it('falls back for an agreement pause with another shape', () => {
    expect(pauseWhy(t, audit({ dimension: 'gender', ratio: 0.7, limit: 0.8 }))).toBe(
      'Audit agreement too low',
    );
  });
});

describe('stagesPausedTwice', () => {
  const row = (stage: 'screening' | 'assessment', liftedAt: Date | null = null) => ({ stage, liftedAt });

  it('lists a stage only when two pauses on it are still active', () => {
    expect(stagesPausedTwice([row('screening'), row('assessment')])).toEqual([]);
    expect(stagesPausedTwice([row('screening'), row('screening', new Date())])).toEqual([]);
    expect(stagesPausedTwice([row('screening'), row('screening')])).toEqual(['screening']);
  });
});
