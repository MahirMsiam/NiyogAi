import { describe, expect, it } from 'vitest';
import { chunkBody } from './chunk';
import { MAX_BODY_CHARS, parseLevel } from './knowledge';

describe('chunkBody', () => {
  it('splits on blank lines and drops empty chunks', () => {
    expect(chunkBody('one\n\ntwo\r\n\r\n   \n\nthree')).toEqual(['one', 'two', 'three']);
    expect(chunkBody('  \n\n  ')).toEqual([]);
  });
  it('splits a long paragraph at the last sentence end, Latin or Bangla', () => {
    const latin = `${'a'.repeat(700)}. ${'b'.repeat(300)}`;
    expect(chunkBody(latin)).toEqual([`${'a'.repeat(700)}.`, 'b'.repeat(300)]);
    const bangla = `${'ক'.repeat(700)}। ${'খ'.repeat(300)}`;
    expect(chunkBody(bangla)).toEqual([`${'ক'.repeat(700)}।`, 'খ'.repeat(300)]);
  });
  it('hard-splits when there is no sentence end, and no chunk exceeds 800', () => {
    const chunks = chunkBody('x'.repeat(2000))!;
    expect(chunks.map((c) => c.length)).toEqual([800, 800, 400]);
  });
  it('refuses a body over 20,000 characters', () => {
    expect(chunkBody('x'.repeat(MAX_BODY_CHARS + 1))).toBeNull();
    expect(chunkBody('x'.repeat(MAX_BODY_CHARS))).not.toBeNull();
  });
});

describe('parseLevel', () => {
  it('accepts 0-5 only', () => {
    expect([0, 3, 5].map(parseLevel)).toEqual([0, 3, 5]);
    for (const bad of [-1, 6, 1.5, '2', null, undefined, NaN]) expect(parseLevel(bad)).toBeNull();
  });
});
