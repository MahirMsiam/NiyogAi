import { z } from 'zod';
import { DomainError, err, ok, type Result } from '@/shared/kernel';

export const EDUCATION_LEVELS = ['ssc', 'hsc', 'diploma', 'bachelor', 'masters', 'phd'] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];
export const educationRank = (l: EducationLevel): number => EDUCATION_LEVELS.indexOf(l);

const sumIs100 = (xs: number[]) => xs.reduce((a, b) => a + b, 0) === 100;

const criterion = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  labelBn: z.string().min(1),
  labelEn: z.string().min(1),
  weight: z.number().int().positive(),
  descriptors: z.object({ 0: z.string().min(1), 2: z.string().min(1), 4: z.string().min(1) }),
});

const rubric = z
  .object({ criteria: z.array(criterion).min(1).max(10) })
  .refine((r) => sumIs100(r.criteria.map((c) => c.weight)), 'criterion weights must sum to 100')
  .refine(
    (r) => new Set(r.criteria.map((c) => c.id)).size === r.criteria.length,
    'criterion ids must be unique',
  );

const thresholds = z
  .object({ advanceMin: z.number().int().min(0).max(100), declineBelow: z.number().int().min(0).max(100) })
  .refine((t) => t.declineBelow <= t.advanceMin, 'declineBelow must not exceed advanceMin');

export const jobConfigSchema = z
  .object({
    eligibility: z.object({
      minEducationLevel: z.enum(EDUCATION_LEVELS),
      allowedSubjects: z.array(z.string().min(1)).max(50),
      minExperienceYears: z.number().min(0).max(50),
      maxAgeYears: z.number().int().min(18).max(70).optional(),
    }),
    screeningRubric: rubric,
    screeningThresholds: thresholds,
    assessmentThresholds: thresholds,
    stageWeights: z
      .object({ s1: z.number().int().min(0), s2: z.number().int().min(0), s3: z.number().int().min(0) })
      .refine((w) => sumIs100([w.s1, w.s2, w.s3]), 'stage weights must sum to 100'),
    assessmentWindowDays: z.number().int().min(1).max(30),
    // Older stored configs lack this field.
    vivaBookingWindowDays: z.number().int().min(1).max(30).default(7),
    offerExpiryDays: z.number().int().min(1).max(30).default(7),
    // Check-in risk band (ONB-05): high below `checkInHighBelow` or a stay answer at most `checkInLeaveAtMost`; medium below `checkInMediumBelow`.
    checkInHighBelow: z.number().min(1).max(5).default(2.5),
    checkInMediumBelow: z.number().min(1).max(5).default(3.5),
    checkInLeaveAtMost: z.number().int().min(1).max(4).default(2),
  })
  .refine((c) => c.checkInHighBelow < c.checkInMediumBelow, {
    message: 'checkInHighBelow must be below checkInMediumBelow',
    path: ['checkInHighBelow'],
  });

export type JobConfig = z.infer<typeof jobConfigSchema>;
export type EligibilityRules = JobConfig['eligibility'];
export type Rubric = JobConfig['screeningRubric'];
export type Criterion = Rubric['criteria'][number];
export type Thresholds = JobConfig['screeningThresholds'];
export type StageWeights = JobConfig['stageWeights'];

/** Template defaults (PRD JOB-01): advance ≥ 70, borderline 65–69, weights 30/30/40, 5-day window. */
export const TEMPLATE_DEFAULTS = {
  screeningThresholds: { advanceMin: 70, declineBelow: 65 },
  assessmentThresholds: { advanceMin: 70, declineBelow: 65 },
  stageWeights: { s1: 30, s2: 30, s3: 40 },
  assessmentWindowDays: 5,
  vivaBookingWindowDays: 7,
  offerExpiryDays: 7,
  checkInHighBelow: 2.5,
  checkInMediumBelow: 3.5,
  checkInLeaveAtMost: 2,
} as const;

export function invalid(message: string, issues: z.core.$ZodIssue[]) {
  const errors = issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  return err(new DomainError('validation_failed', message, { errors }));
}

export function validateJobConfig(input: unknown): Result<JobConfig> {
  const r = jobConfigSchema.safeParse(input);
  if (r.success) return ok(r.data);
  return invalid('Invalid job configuration', r.error.issues);
}
