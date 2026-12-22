import { sql } from 'drizzle-orm';
import { check, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { trust } from '@/shared/db/schemas';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });

/** A pause on automatic declines for one job and stage. Lifting keeps the row (history). */
export const declinePauses = trust.table(
  'decline_pauses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobPostingId: uuid('job_posting_id').notNull(),
    stage: text('stage').notNull(),
    reason: text('reason').notNull(),
    metric: jsonb('metric').notNull(),
    startedAt: ts('started_at').notNull().defaultNow(),
    liftedAt: ts('lifted_at'),
    liftedBy: uuid('lifted_by'),
    liftReason: text('lift_reason'),
  },
  (t) => [
    // At most one active pause per cause for a job and stage.
    uniqueIndex('decline_pauses_active_uq')
      .on(t.jobPostingId, t.stage, t.reason)
      .where(sql`${t.liftedAt} IS NULL`),
    check('decline_pauses_stage', sql`${t.stage} IN ('screening', 'assessment')`),
    check('decline_pauses_reason', sql`${t.reason} IN ('audit_agreement', 'adverse_impact')`),
    check(
      'decline_pauses_lift_complete',
      sql`(${t.liftedAt} IS NULL) = (${t.liftedBy} IS NULL) AND (${t.liftedAt} IS NULL) = (${t.liftReason} IS NULL)`,
    ),
  ],
);

/** The division of each district in the application form. The app may change a division, not add or delete rows. */
export const districtDivisions = trust.table(
  'district_divisions',
  { district: text('district').primaryKey(), division: text('division').notNull() },
  (t) => [
    check(
      'district_divisions_division',
      sql`${t.division} IN ('Barishal','Chattogram','Dhaka','Khulna','Mymensingh','Rajshahi','Rangpur','Sylhet')`,
    ),
  ],
);

/** Type of each known university; spellings with the same `nameKey` are one row. The app may not delete rows. */
export const universityTypes = trust.table(
  'university_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    nameKey: text('name_key')
      .generatedAlwaysAs(sql`trust.university_key(name)`)
      .unique('university_types_name_key_key'),
    type: text('type').notNull(),
  },
  (t) => [check('university_types_type', sql`${t.type} IN ('public','private','national','foreign_other')`)],
);

// Views are defined by hand in drizzle/0031_fairness_analytics.sql.

/** The first decision that is not borderline, per application and stage. The one definition of "pass" (F1). */
export const stageOutcomes = trust
  .view('stage_outcomes', {
    applicationId: uuid('application_id').notNull(),
    jobPostingId: uuid('job_posting_id').notNull(),
    stage: text('stage').notNull(),
    enteredAt: ts('entered_at').notNull(),
    firstOutcome: text('first_outcome'),
    outcomeAt: ts('outcome_at'),
  })
  .existing();

export const applicationProgress = trust
  .view('application_progress', {
    applicationId: uuid('application_id').notNull(),
    jobPostingId: uuid('job_posting_id').notNull(),
    status: text('status').notNull(),
    submittedAt: ts('submitted_at').notNull(),
    screeningPassedAt: ts('screening_passed_at'),
    assessmentPassedAt: ts('assessment_passed_at'),
    vivaPassedAt: ts('viva_passed_at'),
    offeredAt: ts('offered_at'),
  })
  .existing();

/** Protected fields: only the fairness code may read this view. */
export const applicationGroups = trust
  .view('application_groups', {
    applicationId: uuid('application_id').notNull(),
    gender: text('gender').notNull(),
    division: text('division').notNull(),
    universityType: text('university_type').notNull(),
  })
  .existing();

/** Typed names with no type yet: only the mapping editor may read this view. */
export const unmappedUniversities = trust
  .view('unmapped_universities', { nameKey: text('name_key').notNull(), name: text('name').notNull() })
  .existing();
