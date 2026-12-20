import { describe, expect, it } from 'vitest';
import { canTransition, DOCUMENT_STATUSES, isValidNid, nidLast4, normaliseDigits } from './document';

describe('NID number', () => {
  it.each(['1234567890', '1234567890123', '12345678901234567'])('accepts %s', (n) => {
    expect(isValidNid(n)).toBe(true);
  });
  it.each([
    ['9 digits', '123456789'],
    ['11 digits', '12345678901'],
    ['18 digits', '123456789012345678'],
    ['letters', '12345abcde'],
    ['empty', ''],
    ['spaces', '1234 567890'],
    ['a trailing space', '1234567890 '],
  ])('refuses %s', (_n, v) => {
    expect(isValidNid(v)).toBe(false);
  });

  it('turns Bangla digits into ASCII first, so both spellings are the same number', () => {
    expect(normaliseDigits('১২৩৪৫৬৭৮৯০')).toBe('1234567890');
    expect(isValidNid('১২৩৪৫৬৭৮৯০')).toBe(true);
    expect(isValidNid('১২৩৪৫৬৭৮৯০১২৩')).toBe(true);
  });

  it('keeps only the last four digits', () => {
    expect(nidLast4('1234567890')).toBe('7890');
    expect(nidLast4('১২৩৪৫৬৭৮৯০')).toBe('7890');
  });
});

describe('status transitions', () => {
  const allowed: [string, string][] = [
    ['pending', 'verified'],
    ['pending', 'needs_review'],
    ['pending', 'replaced'],
    ['needs_review', 'accepted'],
    ['needs_review', 'replaced'],
    ['verified', 'replaced'],
    ['accepted', 'replaced'],
  ];
  for (const from of DOCUMENT_STATUSES)
    for (const to of DOCUMENT_STATUSES) {
      const ok = allowed.some(([f, t]) => f === from && t === to);
      it(`${from} -> ${to} is ${ok ? 'allowed' : 'refused'}`, () => {
        expect(canTransition(from, to)).toBe(ok);
      });
    }
  it('nothing leaves replaced', () => {
    for (const to of DOCUMENT_STATUSES) expect(canTransition('replaced', to)).toBe(false);
  });
});
