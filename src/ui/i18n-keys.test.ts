import { createTranslator } from 'next-intl';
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
    const values = (o: object): unknown[] =>
      Object.values(o).flatMap((v) => (v && typeof v === 'object' ? values(v) : [v]));
    for (const cat of [bn, en]) {
      expect(values(cat).length).toBeGreaterThan(10);
      expect(values(cat).filter((v) => typeof v !== 'string' || !v.trim())).toEqual([]);
    }
  });
  it('counts vacancies in the right plural form and digits', () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'careers' });
    expect(t('vacancies', { count: 1 })).toBe('1 vacancy');
    expect(t('vacancies', { count: 10 })).toBe('10 vacancies');
    const b = createTranslator({ locale: 'bn', messages: bn, namespace: 'careers' });
    expect(b('vacancies', { count: 10 })).toBe('১০টি পদ');
  });
});
