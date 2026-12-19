import { describe, expect, it } from 'vitest';
import { checkReviewable, REVIEW_WINDOW_MS } from './review-request';

const at = new Date('2026-12-01T00:00:00Z');
const d = (over = {}) => ({ stage: 'screening', actorType: 'system', decidedAt: at, ...over });
const after = (ms: number) => new Date(at.getTime() + ms);

describe('checkReviewable', () => {
  it('accepts an automated decline at day 7 minus 1 ms', () =>
    expect(checkReviewable(d(), after(REVIEW_WINDOW_MS - 1))).toEqual({
      ok: true,
      value: { stage: 'screening' },
    }));
  it('refuses at day 7', () => {
    const r = checkReviewable(d(), after(REVIEW_WINDOW_MS));
    expect(!r.ok && r.error.code).toBe('conflict');
  });
  it('refuses a human decline', () => {
    const r = checkReviewable(d({ actorType: 'human' }), after(1));
    expect(!r.ok && r.error.code).toBe('conflict');
  });
  it('refuses when there is no decision or the stage is viva', () => {
    expect(checkReviewable(undefined, at).ok).toBe(false);
    expect(checkReviewable(d({ stage: 'viva' }), at).ok).toBe(false);
  });
});
