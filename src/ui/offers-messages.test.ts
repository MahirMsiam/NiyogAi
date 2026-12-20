import { describe, expect, it } from 'vitest';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';

type Tree = { [k: string]: string | Tree };
const flat = (o: Tree, p = ''): Record<string, string> =>
  Object.entries(o).reduce<Record<string, string>>(
    (acc, [k, v]) => ({ ...acc, ...(typeof v === 'string' ? { [`${p}${k}`]: v } : flat(v, `${p}${k}.`)) }),
    {},
  );

const mine = (cat: Tree) =>
  Object.entries(flat(cat)).filter(
    ([k]) =>
      k.startsWith('offers.') ||
      k.startsWith('staff.offers.') ||
      k === 'me.openOffer' ||
      k === 'staff.tabs.offers',
  );

describe('offer strings', () => {
  const e = Object.fromEntries(mine(en as Tree));
  const b = Object.fromEntries(mine(bn as Tree));
  it('exist in both catalogues with the same keys', () => {
    expect(Object.keys(e).length).toBeGreaterThan(40);
    for (const k of ['me.openOffer', 'staff.tabs.offers', 'offers.accept', 'staff.offers.approve'])
      expect(e[k], k).toBeTruthy();
    expect(Object.keys(b).sort()).toEqual(Object.keys(e).sort());
  });
  it('are translated, not copied', () => {
    expect(Object.keys(e).filter((k) => b[k] === e[k])).toEqual([]);
  });
});
