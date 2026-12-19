import { describe, expect, it } from 'vitest';
import { dhakaDayRange, pickSample, previousDhakaDay } from './audit-sample';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`);

describe('UNIT-AUDIT-SAMPLE', () => {
  it('100 ids give 5', () => expect(pickSample(ids(100), 's')).toHaveLength(5));
  it('1 id gives 1', () => expect(pickSample(['a'], 's')).toEqual(['a']));
  it('0 ids give none', () => expect(pickSample([], 's')).toEqual([]));
  it('rounds 5% up', () => expect(pickSample(ids(21), 's')).toHaveLength(2));
  it('same seed gives the same sample, whatever the input order', () => {
    const a = pickSample(ids(100), 'day-1');
    expect(pickSample(ids(100), 'day-1')).toEqual(a);
    expect(pickSample([...ids(100)].reverse(), 'day-1')).toEqual(a);
  });
  it('different seeds differ', () => {
    expect(pickSample(ids(100), 'day-1')).not.toEqual(pickSample(ids(100), 'day-2'));
  });
  it('picks distinct members of the input', () => {
    const s = pickSample(ids(100), 'x');
    expect(new Set(s).size).toBe(5);
    for (const id of s) expect(ids(100)).toContain(id);
  });
});

describe('UNIT-AUDIT-DAY', () => {
  it('00:15 Dhaka on the 12th draws the 11th', () =>
    expect(previousDhakaDay(new Date('2026-12-11T18:15:00Z'))).toBe('2026-12-11'));
  it('late evening Dhaka is still the same Dhaka day', () =>
    expect(previousDhakaDay(new Date('2026-12-12T17:59:00Z'))).toBe('2026-12-11'));
  it('a day is 24 hours from 00:00 +06:00', () => {
    const r = dhakaDayRange('2026-12-11')!;
    expect(r.start.toISOString()).toBe('2026-12-10T18:00:00.000Z');
    expect(r.end.getTime() - r.start.getTime()).toBe(86_400_000);
  });
  it('rejects a malformed or impossible day', () => {
    expect(dhakaDayRange('11/12/2026')).toBeNull();
    expect(dhakaDayRange('2026-13-40')).toBeNull();
  });
});
