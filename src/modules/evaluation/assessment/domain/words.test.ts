import { describe, expect, it } from 'vitest';
import { countWords } from './words';

const n = (k: number) => Array.from({ length: k }, (_, i) => `w${i}`).join(' ');

describe('countWords', () => {
  it('counts Bangla words and ignores the danda', () => {
    expect(countWords('আমি রোগীর কথা শুনি।')).toBe(4);
  });
  it('counts English, mixed and numeric text', () => {
    expect(countWords('I listen to the patient.')).toBe(5);
    expect(countWords('আমি listen করি')).toBe(3);
    expect(countWords('Ward 12 has 3.5 beds')).toBe(5);
  });
  it('returns 0 for empty or whitespace and ignores extra whitespace', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('  \n\t ')).toBe(0);
    expect(countWords('  one \n\n two   three  ')).toBe(3);
    expect(countWords('...!? —')).toBe(0);
  });
  it('treats apostrophes as part of a word and hyphens as separators (UAX 29)', () => {
    expect(countWords("don't")).toBe(1);
    expect(countWords('well-known')).toBe(2);
  });
  it('separates 300 from 301 words', () => {
    expect(countWords(n(300))).toBe(300);
    expect(countWords(n(301))).toBe(301);
  });
});
