import { describe, expect, it } from 'vitest';
import { averageRatings } from './scores';

const sheet = (k: number, c: number, p: number, r: number) => ({
  ratings: { knowledge: k, communication: c, problem_solving: p, role_fit: r } as never,
});

describe('averageRatings', () => {
  it('averages each criterion, to one decimal', () => {
    expect(averageRatings([sheet(5, 4, 3, 1), sheet(4, 4, 3, 2), sheet(4, 5, 3, 2)])).toEqual({
      knowledge: 4.3,
      communication: 4.3,
      problem_solving: 3,
      role_fit: 1.7,
    });
  });
  it('gives zeros for no sheets', () => {
    expect(averageRatings([])).toEqual({ knowledge: 0, communication: 0, problem_solving: 0, role_fit: 0 });
  });
});
