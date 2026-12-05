import { describe, expect, it } from 'vitest';
import { checkEligibility, type EligibilityRules } from './eligibility';

const rules: EligibilityRules = {
  minEducationLevel: 'bachelor',
  allowedSubjects: [],
  minExperienceYears: 0,
};
const answers = { educationLevel: 'bachelor', subject: 'Pharmacy', experienceYears: 0 };
// 00:00 on 1 January 2027 in Dhaka.
const closes = new Date('2026-12-31T18:00:00Z');
const failed = (a: object = {}, r: Partial<EligibilityRules> = {}) =>
  checkEligibility({ ...answers, ...a }, { ...rules, ...r }, closes).failed;

describe('UNIT-SCR-ELIG', () => {
  it('bachelor passes min bachelor', () => {
    expect(checkEligibility(answers, rules, closes)).toEqual({ eligible: true, failed: [] });
  });
  it('hsc fails min bachelor with min_education', () => {
    expect(failed({ educationLevel: 'hsc' })).toEqual(['min_education']);
  });
  it('subject " Pharmacy " matches allowed "pharmacy"', () => {
    expect(failed({ subject: ' Pharmacy ' }, { allowedSubjects: ['pharmacy'] })).toEqual([]);
    expect(failed({ subject: 'History' }, { allowedSubjects: ['pharmacy'] })).toEqual(['subject']);
  });
  it('empty allowedSubjects accepts any', () => {
    expect(failed({ subject: 'History' })).toEqual([]);
  });
  it('with maxAgeYears 30, a candidate aged exactly 30 on closes_at passes', () => {
    expect(failed({ dateOfBirth: '1997-01-01' }, { maxAgeYears: 30 })).toEqual([]);
    // Turns 31 the day after closing, in Dhaka.
    expect(failed({ dateOfBirth: '1996-01-02' }, { maxAgeYears: 30 })).toEqual([]);
  });
  it('a candidate who turned 31 the day before closes_at fails max_age', () => {
    expect(failed({ dateOfBirth: '1995-12-31' }, { maxAgeYears: 30 })).toEqual(['max_age']);
  });
  it('missing DOB with maxAge rule fails max_age', () => {
    expect(failed({}, { maxAgeYears: 30 })).toEqual(['max_age']);
  });
  it('two failed rules are both listed', () => {
    expect(failed({ educationLevel: 'hsc' }, { minExperienceYears: 2 })).toEqual([
      'min_education',
      'min_experience',
    ]);
  });
});
