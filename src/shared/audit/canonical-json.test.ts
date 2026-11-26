import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json';

describe('canonicalJson', () => {
  it('orders keys', () => expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}'));
  it('orders nested keys', () => expect(canonicalJson({ z: { y: 1, x: 2 } })).toBe('{"z":{"x":2,"y":1}}'));
  it('drops undefined fields', () => expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}'));
  it('keeps array order', () => expect(canonicalJson([3, 1, { b: 1, a: 1 }])).toBe('[3,1,{"a":1,"b":1}]'));
  it('serialises dates as ISO strings', () =>
    expect(canonicalJson({ d: new Date('2026-11-27T10:00:00.000Z') })).toBe(
      '{"d":"2026-11-27T10:00:00.000Z"}',
    ));
  it('serialises bigint as a string', () => expect(canonicalJson({ n: 10n })).toBe('{"n":"10"}'));
});
