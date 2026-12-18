import { describe, expect, it } from 'vitest';
import { pickSample } from './audit-sample';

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
