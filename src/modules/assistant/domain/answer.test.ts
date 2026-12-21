import { describe, expect, it } from 'vitest';
import { stripUrls, validCitations } from './answer';

describe('stripUrls', () => {
  it.each([
    ['See https://evil.example/x?a=1 now', 'See now'],
    ['Go to www.shapla.com/jobs today', 'Go to today'],
    ['Write hr@shapla.test please', 'Write please'],
    ['click javascript:alert(1) here', 'click here'],
    ['visit shapla.org/policy for more', 'visit for more'],
    ['mailto:a@b.co and data:text/html,x', 'and'],
  ])('%s', (input, out) => {
    expect(stripUrls(input)).toBe(out);
  });
  it('leaves plain text and Bangla alone', () => {
    expect(stripUrls('আপনার আবেদন যাচাই চলছে।')).toBe('আপনার আবেদন যাচাই চলছে।');
    expect(stripUrls('Leave is 5 days. Ask HR.')).toBe('Leave is 5 days. Ask HR.');
  });
});

describe('validCitations', () => {
  it('drops ids that were not handed to the model, and duplicates', () => {
    expect(validCitations(['a', 'zzz', 'a', 'status'], new Set(['a', 'b']))).toEqual(['a']);
    expect(validCitations(['status'], new Set(['status']))).toEqual(['status']);
    expect(validCitations([], new Set(['a']))).toEqual([]);
  });

  it('accepts the id as the model copied it with its mark, and still only ids that were handed out', () => {
    const allowed = new Set(['abc', 'status']);
    expect(validCitations(['chunk:abc', '[chunk:status]', ' abc ', 'chunk:zzz'], allowed)).toEqual([
      'abc',
      'status',
    ]);
  });
});
