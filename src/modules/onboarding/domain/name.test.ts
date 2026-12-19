import { describe, expect, it } from 'vitest';
import { namesMatch, normaliseName } from './name';

describe('namesMatch', () => {
  it('ignores case, spacing and surrounding whitespace', () => {
    expect(namesMatch('  Rahim   UDDIN ', 'Rahim Uddin')).toBe(true);
  });

  it('treats decomposed Bangla vowel signs as their NFC form', () => {
    const composed = '\u0995\u09CC'; // KA + AU vowel sign (composed)
    const decomposed = '\u0995\u09C7\u09D7'; // KA + E sign + AU length mark: canonically equal to the above
    expect(decomposed).not.toBe(composed);
    expect(namesMatch(decomposed, composed)).toBe(true);
  });

  it('rejects a different name and an empty one on either side', () => {
    expect(namesMatch('Rahim Udin', 'Rahim Uddin')).toBe(false);
    expect(namesMatch('', 'Rahim')).toBe(false);
    expect(namesMatch('   ', '   ')).toBe(false);
    expect(namesMatch('Rahim', '')).toBe(false);
  });

  it('normalises whitespace runs and case', () => {
    expect(normaliseName('  A \t B ')).toBe('a b');
  });
});
