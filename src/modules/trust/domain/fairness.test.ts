import { describe, expect, it } from 'vitest';
import { compare, DIMENSIONS, type Dimension, type GroupCount } from './fairness';

const g = (group: string, passed: number, n: number, dimension: Dimension = 'gender'): GroupCount => ({
  dimension,
  group,
  n,
  passed,
});
const gender = (counts: GroupCount[], limitPct = 80) => compare(counts, limitPct).lines.gender;
const line = (counts: GroupCount[], group: string, limitPct = 80) =>
  gender(counts, limitPct).find((l) => l.group === group);
const tooFew = { state: 'too_few', size: null, ratePct: null, ratio: null };

describe('UNIT-FAIR warnings', () => {
  it('7/10 against 9/10 warns without a breach', () => {
    const counts = [g('female', 7, 10), g('male', 9, 10)];
    expect(line(counts, 'female')).toEqual({
      group: 'female',
      state: 'warning',
      size: '10-19',
      ratePct: 70,
      ratio: 0.75,
    });
    expect(compare(counts, 80).breach).toBeNull();
    expect(compare(counts, 80).limit).toBe(0.8);
  });

  it.each([
    [8, 10, 10, 10],
    [12, 25, 15, 25],
    [6, 10, 9, 12], // a float quotient gives 0.7999999999999999 here
  ])('%i/%i against %i/%i is exactly 0.8 and does not warn', (p, n, bestP, bestN) => {
    expect(line([g('female', p, n), g('male', bestP, bestN)], 'female')).toMatchObject({
      state: 'ok',
      ratio: 0.8,
    });
  });

  it('79/100 against 100/100 warns and shows 0.75', () => {
    const counts = [g('female', 79, 100), g('male', 100, 100)];
    expect(line(counts, 'female')).toMatchObject({ state: 'warning', size: '100+', ratio: 0.75 });
  });

  it('a raised limit of 90 makes 12/25 against 15/25 warn', () => {
    const counts = [g('female', 12, 25), g('male', 15, 25)];
    expect(line(counts, 'female', 90)).toMatchObject({ state: 'warning' });
    expect(compare(counts, 90).limit).toBe(0.9);
  });

  it('tied top rates are both highest', () => {
    const lines = gender([g('female', 8, 10), g('male', 16, 20)]);
    expect(lines.slice(0, 2).map((l) => [l.state, l.ratio])).toEqual([
      ['highest', 1],
      ['highest', 1],
    ]);
  });
});

describe('UNIT-FAIR small and missing groups', () => {
  const two = [g('female', 8, 10), g('male', 8, 10)];

  it('a group of 9 at 100% is never the reference and shows only too_few', () => {
    const counts = [...two, g('other', 9, 9)];
    expect(line(counts, 'other')).toEqual({ group: 'other', ...tooFew });
    expect(line(counts, 'female')).toMatchObject({ state: 'highest' });
    expect(compare(counts, 80).breach).toBeNull();
  });

  it('a group with nobody gives the same line as a group of 9', () => {
    expect(line(two, 'other')).toEqual(line([...two, g('other', 3, 9)], 'other'));
  });

  it.each([
    ['one group of 10 or more', [g('female', 5, 10), g('male', 0, 9)]],
    ['nobody passed', [g('female', 0, 10), g('male', 0, 20)]],
  ])('%s gives no ratio and no breach', (_, counts) => {
    expect(line(counts, 'female')).toMatchObject({ state: 'no_ratio', size: '10-19', ratio: null });
    expect(compare(counts, 80).breach).toBeNull();
  });

  it('lists every group of every dimension in the fixed order', () => {
    const { lines } = compare([], 80);
    for (const [dimension, groups] of Object.entries(DIMENSIONS))
      expect(lines[dimension as Dimension].map((l) => l.group)).toEqual([
        ...groups,
        ...(dimension === 'gender' ? [] : ['unmapped']),
      ]);
  });

  it('nobody unmapped looks the same as 9 unmapped', () => {
    const nine = [g('unmapped', 3, 9, 'division'), g('unmapped', 3, 9, 'university_type')];
    expect(compare([], 80)).toEqual(compare(nine, 80));
  });

  it.each([
    [200, { state: 'not_compared', size: '100+', ratePct: null, ratio: null }],
    [9, tooFew],
  ])('unmapped with %i people is last, never the reference and never a breach', (n, shown) => {
    const type = (group: string, passed: number, of: number) => g(group, passed, of, 'university_type');
    const mapped = [type('public', 50, 100), type('private', 45, 100)];
    for (const passed of [0, n]) {
      const out = compare([type('unmapped', passed, n), ...mapped], 80);
      const lines = out.lines.university_type;
      expect(lines.at(-1)).toEqual({ group: 'unmapped', ...shown });
      expect(lines.slice(0, -1)).toEqual(compare(mapped, 80).lines.university_type.slice(0, -1));
      expect(out.breach).toBeNull();
    }
  });
});

describe('UNIT-FAIR breach (D1 = B)', () => {
  const breach = (...counts: GroupCount[]) => compare(counts, 80).breach;

  it('60/200 against 120/200 is a breach of 0.5', () => {
    expect(breach(g('female', 60, 200), g('male', 120, 200))).toEqual({ dimension: 'gender', ratio: 0.5 });
  });

  it('a noisy group with the lowest ratio does not set the breach', () => {
    const counts = [g('female', 90, 100), g('male', 6, 10), g('other', 68, 100)];
    expect(breach(...counts)).toEqual({ dimension: 'gender', ratio: 0.75 });
  });

  it('a noisy reference does not hide a gap against another group', () => {
    const counts = [g('female', 9, 10), g('male', 320, 400), g('other', 232, 400)];
    expect(breach(...counts)).toEqual({ dimension: 'gender', ratio: 0.7 });
  });

  it('a group of 9 never takes part in a pair', () => {
    expect(breach(g('female', 0, 9), g('male', 100, 100))).toBeNull();
  });

  it('nobody passing in one group is a breach of 0', () => {
    expect(breach(g('female', 0, 50), g('male', 30, 50))).toEqual({ dimension: 'gender', ratio: 0 });
  });

  it('a pooled rate of 0 or 1 is not a breach', () => {
    expect(breach(g('female', 0, 50), g('male', 0, 50))).toBeNull();
    expect(breach(g('female', 50, 50), g('male', 50, 50))).toBeNull();
  });

  it('takes the lowest ratio over all dimensions', () => {
    const counts = [
      g('female', 60, 200),
      g('male', 120, 200),
      g('Dhaka', 30, 200, 'division'),
      g('Sylhet', 120, 200, 'division'),
    ];
    expect(breach(...counts)).toEqual({ dimension: 'division', ratio: 0.25 });
  });
});

describe('UNIT-FAIR breach across dimensions', () => {
  it('names the lower dimension when both round down to the same step', () => {
    const counts = [
      g('female', 118, 200),
      g('male', 200, 200),
      g('Dhaka', 112, 200, 'division'),
      g('Sylhet', 200, 200, 'division'),
    ];
    expect(compare(counts, 80).breach).toEqual({ dimension: 'division', ratio: 0.55 });
  });
});

describe('UNIT-FAIR privacy (F2)', () => {
  it('every displayed size and rate of 10 to 99 people fits at least 5 real counts', () => {
    const fits = new Map<string, number>();
    for (let n = 10; n <= 99; n++)
      for (let passed = 0; passed <= n; passed++) {
        const shown = line([g('female', passed, n), g('male', 1, 10)], 'female')!;
        const key = `${shown.size} ${shown.ratePct}`;
        fits.set(key, (fits.get(key) ?? 0) + 1);
      }
    expect(fits.size).toBe(63);
    expect([...fits].filter(([, count]) => count < 5)).toEqual([]);
  });
});
