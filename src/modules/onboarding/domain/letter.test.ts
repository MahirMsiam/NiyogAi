import { describe, expect, it } from 'vitest';
import { LETTER_VERSION, letterParts, letterSha256, renderLetter, type LetterInput } from './letter';

const FIXTURE: LetterInput = {
  candidateName: 'Rahim Uddin',
  positionTitleBn: 'মেডিক্যাল ইনফরমেশন অফিসার',
  positionTitleEn: 'Medical Information Officer',
  salary: 30000,
  joiningDate: '2027-01-15',
  location: 'Dhaka',
  reportingManagerName: 'Karim Hasan',
  reportingManagerEmail: 'karim@example.test',
  expiresAt: new Date('2026-12-27T10:00:00.000Z'),
};

describe('offer-letter-v1', () => {
  it('has the pinned version', () => expect(LETTER_VERSION).toBe('offer-letter-v1'));

  it.each(['bn', 'en'] as const)('shows the terms in %s', (locale) => {
    const html = renderLetter(FIXTURE, locale);
    for (const v of ['30000', '2027-01-15', 'Karim Hasan', 'Rahim Uddin', 'Dhaka', 'BDT'])
      expect(html).toContain(v);
  });

  it('escapes every value', () => {
    const html = renderLetter({ ...FIXTURE, candidateName: '<script>x</script>' }, 'en');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it.each(['bn', 'en'] as const)('has structured parts in %s, with names as plain text', (locale) => {
    const p = letterParts({ ...FIXTURE, candidateName: '<script>x</script>' }, locale);
    const values = p.rows.map((r) => r.value);
    expect(values).toContain('30000');
    expect(values).toContain('2027-01-15');
    expect(values.some((v) => v.includes('Karim Hasan'))).toBe(true);
    expect(p.greeting).toContain('<script>x</script>');
    expect(p.locale).toBe(locale);
  });

  it('is stable for equal input', () => {
    expect(letterSha256({ ...FIXTURE })).toBe(letterSha256({ ...FIXTURE }));
  });

  const CHANGED: LetterInput = {
    candidateName: 'Rahim Uddin2',
    positionTitleBn: 'অফিসার',
    positionTitleEn: 'Officer',
    salary: 30001,
    joiningDate: '2027-01-16',
    location: 'Chattogram',
    reportingManagerName: 'Karim Hasan2',
    reportingManagerEmail: 'karim2@example.test',
    expiresAt: new Date('2026-12-28T10:00:00.000Z'),
  };
  it.each(Object.keys(CHANGED) as (keyof LetterInput)[])('the hash changes when %s changes', (k) => {
    expect(letterSha256({ ...FIXTURE, [k]: CHANGED[k] })).not.toBe(letterSha256(FIXTURE));
  });

  // Immutable once used: any edit to the letter text means a new offer-letter-v2, never an edit of v1.
  it('golden hash', () => {
    expect(letterSha256(FIXTURE)).toBe('155e567a3d86c18a9c9cc47010e918f071fb3868a75f377f33cde0e28a262534');
  });
});
