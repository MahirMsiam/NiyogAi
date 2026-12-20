import { describe, expect, it } from 'vitest';
import {
  EDUCATION_LEVELS,
  educationRank,
  TEMPLATE_DEFAULTS,
  validateJobConfig,
  type JobConfig,
} from './config';

const rubric = {
  criteria: [
    {
      id: 'knowledge',
      labelBn: 'জ্ঞান',
      labelEn: 'Knowledge',
      weight: 40,
      descriptors: { 0: 'none', 2: 'some', 4: 'strong' },
    },
    {
      id: 'field',
      labelBn: 'মাঠ',
      labelEn: 'Field',
      weight: 30,
      descriptors: { 0: 'none', 2: 'some', 4: 'strong' },
    },
    {
      id: 'comm',
      labelBn: 'যোগাযোগ',
      labelEn: 'Communication',
      weight: 30,
      descriptors: { 0: 'none', 2: 'some', 4: 'strong' },
    },
  ],
};
const valid = (over: Partial<JobConfig> = {}): unknown => ({
  eligibility: { minEducationLevel: 'bachelor', allowedSubjects: ['Pharmacy'], minExperienceYears: 0 },
  screeningRubric: rubric,
  screeningThresholds: TEMPLATE_DEFAULTS.screeningThresholds,
  assessmentThresholds: TEMPLATE_DEFAULTS.assessmentThresholds,
  stageWeights: TEMPLATE_DEFAULTS.stageWeights,
  assessmentWindowDays: 5,
  ...over,
});

describe('job config', () => {
  it('accepts template defaults 70/65 and 30/30/40', () => {
    expect(TEMPLATE_DEFAULTS.screeningThresholds).toEqual({ advanceMin: 70, declineBelow: 65 });
    expect(TEMPLATE_DEFAULTS.stageWeights).toEqual({ s1: 30, s2: 30, s3: 40 });
    expect(validateJobConfig(valid()).ok).toBe(true);
  });
  it('rejects rubric weights not summing to 100', () => {
    const bad = { criteria: rubric.criteria.map((c, i) => (i === 0 ? { ...c, weight: 41 } : c)) };
    expect(validateJobConfig(valid({ screeningRubric: bad })).ok).toBe(false);
  });
  it('rejects declineBelow > advanceMin', () => {
    expect(validateJobConfig(valid({ screeningThresholds: { advanceMin: 60, declineBelow: 65 } })).ok).toBe(
      false,
    );
  });
  it('rejects stage weights not summing to 100', () => {
    expect(validateJobConfig(valid({ stageWeights: { s1: 30, s2: 30, s3: 30 } })).ok).toBe(false);
  });
  it('rejects duplicate criterion ids', () => {
    const dup = { criteria: [rubric.criteria[0]!, { ...rubric.criteria[0]!, weight: 60 }] };
    expect(validateJobConfig(valid({ screeningRubric: dup })).ok).toBe(false);
  });
  it('education levels are ordered ssc < hsc < diploma < bachelor < masters < phd', () => {
    expect(EDUCATION_LEVELS).toEqual(['ssc', 'hsc', 'diploma', 'bachelor', 'masters', 'phd']);
    expect(educationRank('hsc')).toBeLessThan(educationRank('bachelor'));
  });
  it('validation errors name the failing field', () => {
    const r = validateJobConfig(valid({ assessmentWindowDays: 0 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.error.details)).toContain('assessmentWindowDays');
  });

  it('defaults the viva booking window to 7 days and bounds it 1-30', () => {
    const r = validateJobConfig(valid());
    expect(r.ok && r.value.vivaBookingWindowDays).toBe(7);
    expect(validateJobConfig(valid({ vivaBookingWindowDays: 0 })).ok).toBe(false);
    expect(validateJobConfig(valid({ vivaBookingWindowDays: 31 })).ok).toBe(false);
    expect(validateJobConfig(valid({ vivaBookingWindowDays: 30 })).ok).toBe(true);
  });

  it('defaults the offer expiry to 7 days and bounds it 1-30', () => {
    const r = validateJobConfig(valid());
    expect(r.ok && r.value.offerExpiryDays).toBe(7);
    expect(validateJobConfig(valid({ offerExpiryDays: 0 })).ok).toBe(false);
    expect(validateJobConfig(valid({ offerExpiryDays: 31 })).ok).toBe(false);
    expect(validateJobConfig(valid({ offerExpiryDays: 1 })).ok).toBe(true);
    expect(validateJobConfig(valid({ offerExpiryDays: 30 })).ok).toBe(true);
  });

  it('defaults the check-in thresholds (2.5, 3.5, 2), so an older frozen version still parses', () => {
    const r = validateJobConfig(valid());
    expect(
      r.ok && [r.value.checkInHighBelow, r.value.checkInMediumBelow, r.value.checkInLeaveAtMost],
    ).toEqual([2.5, 3.5, 2]);
  });

  it('bounds the check-in thresholds 1-5 and needs high below medium', () => {
    expect(validateJobConfig(valid({ checkInHighBelow: 0.5 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInMediumBelow: 5.5 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInLeaveAtMost: 0 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInLeaveAtMost: 2.5 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInLeaveAtMost: 5 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInLeaveAtMost: 4 })).ok).toBe(true);
    expect(validateJobConfig(valid({ checkInHighBelow: 3.5, checkInMediumBelow: 3.5 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInHighBelow: 4, checkInMediumBelow: 3 })).ok).toBe(false);
    expect(validateJobConfig(valid({ checkInHighBelow: 2, checkInMediumBelow: 3 })).ok).toBe(true);
  });
});
