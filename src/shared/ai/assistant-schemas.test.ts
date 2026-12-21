import { describe, expect, it } from 'vitest';
import { practiceFeedbackSchema } from './assistant-schemas';

const ratings = { relevance: 3, reasoning: 3, example: 3 };

describe('practiceFeedbackSchema', () => {
  it('keeps the first two when a model writes three strengths or improvements', () => {
    const r = practiceFeedbackSchema.safeParse({
      strengths: ['a', 'b', 'c'],
      improvements: ['x', 'y', 'z'],
      ratings,
    });
    expect(r.success && r.data.strengths).toEqual(['a', 'b']);
    expect(r.success && r.data.improvements).toEqual(['x', 'y']);
  });

  it('still refuses fewer than two points or a rating outside 0 to 4', () => {
    expect(
      practiceFeedbackSchema.safeParse({ strengths: ['a'], improvements: ['x', 'y'], ratings }).success,
    ).toBe(false);
    expect(
      practiceFeedbackSchema.safeParse({
        strengths: ['a', 'b'],
        improvements: ['x', 'y'],
        ratings: { ...ratings, example: 5 },
      }).success,
    ).toBe(false);
  });
});
