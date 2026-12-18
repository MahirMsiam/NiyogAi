import { describe, expect, it } from 'vitest';
import { assessmentOutcome, stageScore } from './outcome';

const weights = { s1: 30, s2: 30, s3: 40 };
const thresholds = { advanceMin: 70, declineBelow: 65 };
const rubric = {
  criteria: [
    { id: 'a', weight: 60 },
    { id: 'b', weight: 40 },
  ],
};
const run = (over: Partial<Parameters<typeof assessmentOutcome>[0]> = {}) =>
  assessmentOutcome({
    scores: { 1: 80, 2: 80, 3: 80 },
    weights,
    thresholds,
    incomplete: false,
    shadow: false,
    ...over,
  });

describe('stageScore', () => {
  it('averages per-answer rubric scores; a missing answer counts 0', () => {
    const full = {
      id: 'x',
      criteria: [
        { id: 'a', rating: 4 as const },
        { id: 'b', rating: 4 as const },
      ],
    };
    const half = {
      id: 'y',
      criteria: [
        { id: 'a', rating: 2 as const },
        { id: 'b', rating: 2 as const },
      ],
    };
    const exp = ['x', 'y', 'z'].map((id) => ({ id, rubric }));
    expect(stageScore(exp.slice(0, 2), [full, half])).toBe(75);
    expect(stageScore(exp, [full, half])).toBe(50);
  });
});

describe('assessmentOutcome', () => {
  it('advances at 80 and declines at 60 when shadow is off', () => {
    expect(run()).toMatchObject({ combined: 80, band: 'advance', reviewReason: null });
    expect(run({ scores: { 1: 60, 2: 60, 3: 60 } })).toMatchObject({ band: 'decline', aiBand: 'decline' });
  });
  it('sends the borderline band to review', () => {
    expect(run({ scores: { 1: 67, 2: 67, 3: 67 } })).toMatchObject({
      band: 'borderline',
      reviewReason: 'borderline',
    });
  });
  it('shadow mode reviews whatever the score but keeps the AI band', () => {
    expect(run({ shadow: true })).toMatchObject({
      band: 'borderline',
      aiBand: 'advance',
      reviewReason: 'shadow_mode',
    });
  });
  it('incomplete reviews even when the score would decline', () => {
    expect(run({ scores: { 1: 10, 2: 0, 3: 0 }, incomplete: true })).toMatchObject({
      band: 'borderline',
      aiBand: 'decline',
      reviewReason: 'incomplete',
    });
  });
  it('AI unavailable reviews with no score', () => {
    expect(run({ scores: null })).toEqual({
      combined: null,
      aiBand: null,
      band: 'borderline',
      reviewReason: 'ai_unavailable',
    });
  });
});
