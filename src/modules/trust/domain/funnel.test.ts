import { describe, expect, it } from 'vitest';
import { buildFunnel, type Standing } from './funnel';

const at = (status: string, passed: 0 | 1 | 2 | 3, n = 1): Standing => ({
  status,
  screening: passed > 0,
  assessment: passed > 1,
  viva: passed > 2,
  n,
});
const row = (groups: Standing[], stage: string) => buildFunnel(groups).find((r) => r.stage === stage)!;

describe('UNIT-FUNNEL', () => {
  it('an empty list gives four rows of zeros', () => {
    expect(buildFunnel([])).toEqual(
      ['screening', 'assessment', 'viva', 'offer'].map((stage) => ({
        stage,
        reached: 0,
        passed: 0,
        notPassed: 0,
        left: 0,
        inProgress: 0,
      })),
    );
  });

  it.each([
    ['declined', 'notPassed'],
    ['not_selected', 'notPassed'],
    ['lapsed', 'left'],
    ['withdrawn', 'left'],
    ['offer_declined', 'left'],
    ['screen_review', 'inProgress'],
    ['offered', 'inProgress'],
  ] as const)('%s counts as %s at the first stage not passed', (status, bucket) => {
    (['screening', 'assessment', 'viva', 'offer'] as const).forEach((stage, passed) => {
      expect(row([at(status, passed as 0 | 1 | 2 | 3)], stage)).toMatchObject({ reached: 1, [bucket]: 1 });
    });
  });

  it('hired passed the offer, whatever the earlier flags say', () => {
    for (const r of buildFunnel([at('hired', 0, 2)])) expect(r).toMatchObject({ reached: 2, passed: 2 });
  });

  it('a later advance without an earlier one stands at the earlier stage', () => {
    expect(row([{ ...at('declined', 0), assessment: true }], 'screening').notPassed).toBe(1);
  });

  it('a mixed list adds up, and each row reaches what the row before passed', () => {
    const rows = buildFunnel([
      at('declined', 0, 7),
      at('screening', 0, 3),
      at('withdrawn', 1, 2),
      at('viva_invited', 2, 5),
      at('not_selected', 2, 4),
      at('offer_declined', 3, 1),
      at('selected', 3, 2),
      at('hired', 3, 6),
    ]);
    expect(rows.map((r) => [r.reached, r.passed, r.notPassed, r.left, r.inProgress])).toEqual([
      [30, 20, 7, 0, 3],
      [20, 18, 0, 2, 0],
      [18, 9, 4, 0, 5],
      [9, 6, 0, 1, 2],
    ]);
  });
});
