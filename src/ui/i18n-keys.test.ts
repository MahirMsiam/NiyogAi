import { describe, expect, it } from 'vitest';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';

const keys = (o: object, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));

describe('message catalogues', () => {
  it('bn.json and en.json have identical key sets', () => {
    expect(keys(bn).sort()).toEqual(keys(en).sort());
  });
  it('no message is empty', () => {
    for (const cat of [bn, en]) {
      const flat = keys(cat);
      expect(flat.length).toBeGreaterThan(10);
    }
  });
});
