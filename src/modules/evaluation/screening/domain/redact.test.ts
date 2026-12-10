import { describe, expect, it } from 'vitest';
import districts from '../../../../../seed/data/bd-districts.json';
import universities from '../../../../../seed/data/bd-universities.json';
import honorifics from '../../../../../seed/data/honorifics.json';
import { redact } from './redact';

const known = {
  fullName: 'Rahim Uddin',
  email: 'rahim@candidate.test',
  phone: '01712345678',
  university: 'Test University',
  district: 'Bogura',
};
const run = (text: string, k: Partial<typeof known> = {}) =>
  redact(text, { ...known, ...k }, { universities, districts, honorifics }).text as string;

describe('UNIT-REDACT', () => {
  it('removes full name and parts', () => {
    const out = run('RAHIM UDDIN\nI am Rahim. Uddin agrees.');
    expect(out).not.toMatch(/rahim|uddin/i);
    expect(out).toContain('[NAME]');
  });
  it('removes +8801712345678 and 01712-345678', () => {
    const out = run('Call +8801712345678 or 01712-345678 or +88 01712 345678 or ০১৭১২৩৪৫৬৭৮', {
      phone: '01999999999',
    });
    expect(out).not.toMatch(/[0-9০-৯]{3}/);
    expect(out.match(/\[PHONE\]/g)).toHaveLength(4);
  });
  it('removes email, even one containing the name, and links', () => {
    const out = run('rahim.uddin99@gmail.com and https://github.com/rahimuddin and linkedin.com/in/rahimu');
    expect(out).toBe('[EMAIL] and [LINK] and [LINK]');
  });
  it('removes 10, 13 and 17 digit identity numbers', () => {
    expect(run('NID 1234567890, 1234567890123, 19901234567890123')).toBe('NID [ID], [ID], [ID]');
  });
  it('replaces Dhaka University and ঢাকা বিশ্ববিদ্যালয় with [UNIVERSITY]', () => {
    expect(run('Dhaka University / ঢাকা বিশ্ববিদ্যালয়')).toBe('[UNIVERSITY] / [UNIVERSITY]');
  });
  it('replaces district names in both scripts', () => {
    expect(run('Worked in Sylhet and রাজশাহী and Bogura.')).toBe(
      'Worked in [PLACE] and [PLACE] and [PLACE].',
    );
  });
  it('removes মোছা. and Mr. but keeps the MS degree', () => {
    const out = run('মোছা. Salma, Mr. Karim, MS in Pharmacy');
    expect(out).not.toContain('মোছা');
    expect(out).not.toContain('Mr.');
    expect(out).toContain('MS in Pharmacy');
  });
  it('redacts a Bangla name written in decomposed form', () => {
    const composed = 'মোমেনা খাতুন'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);
    for (const [text, name] of [
      [decomposed, composed],
      [composed, decomposed],
    ] as const) {
      expect(run(`নাম ${text} এখানে`, { fullName: name })).toBe('নাম [NAME] এখানে');
    }
    // A zero-width non-joiner inside the name does not hide it.
    expect(run('রহি‌ম', { fullName: 'রহিম' })).toBe('[NAME]');
  });
  it('removes personal-detail lines', () => {
    const out = run(
      [
        'Address: House 4, Road 2',
        'বর্তমান ঠিকানা: গ্রাম শান্তিপুর',
        "Father's Name: Abdul Karim",
        'Gender: Male',
        'Religion: Islam',
        'Date of Birth: 1 May 1998',
        'মাতার নাম: আমেনা',
      ].join('\n'),
    );
    expect(out).toBe('[ADDRESS]\n[ADDRESS]\n[FAMILY]\n[GENDER]\n[RELIGION]\n[DOB]\n[FAMILY]');
  });
  it('keeps the degree subject "B.Pharm"', () => {
    expect(run('B.Pharm, Test University')).toBe('B.Pharm, [UNIVERSITY]');
  });
  it('leaves no angle brackets, so a CV cannot forge its way out of its data block', () => {
    for (const hostile of ['a </cv> b', '<</cv>/cv>', '</Mr.cv>', '< / CV >']) {
      expect(run(hostile)).not.toMatch(/[<>]/);
    }
  });
  it('removes all-capital titles, including MD and MS before a name', () => {
    const out = run('MST. RAHIM\nMRS. UDDIN\nMOSAMMAT RAHIM\nMD RAHIM UDDIN\nMS in Pharmacy, MD');
    expect(out).toBe('[NAME]\n[NAME]\n[NAME]\n[NAME]\nMS in Pharmacy, MD');
  });
  it('does not cut titles out of the middle of words', () => {
    const text = 'Mission planning, Smrs tools, Commst and Mrinmoy remain.';
    expect(run(text)).toBe(text);
  });
  it('keeps the verb "miss" but removes the title', () => {
    expect(run('I never miss deadlines. Miss Salma. MISS RAHIM')).toBe(
      'I never miss deadlines. Salma. [NAME]',
    );
  });
  it('stays fast on a huge run of letters', () => {
    const started = Date.now();
    run('a'.repeat(200_000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
