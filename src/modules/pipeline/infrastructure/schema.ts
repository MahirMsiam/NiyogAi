import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { pipeline } from '@/shared/db/schemas';
import type { ApplicationStatus } from '../domain/status';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });

/** PII lives only here, so retention can delete it and keep the application rows. */
export const candidates = pipeline.table('candidates', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().unique(),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  district: text('district').notNull(),
  gender: text('gender'),
  university: text('university').notNull(),
  dateOfBirth: date('date_of_birth'),
  preferredLocale: text('preferred_locale').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const applications = pipeline.table(
  'applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Null once retention has deleted the candidate; the row stays for statistics (03 §C).
    candidateId: uuid('candidate_id').references(() => candidates.id, { onDelete: 'set null' }),
    jobPostingId: uuid('job_posting_id').notNull(),
    jobConfigVersionId: uuid('job_config_version_id').notNull(),
    status: text('status').$type<ApplicationStatus>().notNull().default('submitted'),
    version: integer('version').notNull().default(1),
    educationLevel: text('education_level').notNull(),
    subject: text('subject').notNull(),
    passingYear: integer('passing_year').notNull(),
    experienceYears: real('experience_years').notNull(),
    cvFileId: uuid('cv_file_id'),
    consentVersion: text('consent_version').notNull(),
    consentedAt: ts('consented_at').notNull(),
    submittedAt: ts('submitted_at').notNull(),
    statusChangedAt: ts('status_changed_at').notNull(),
    /** When the candidate was last invited; the assessment window counts from here. */
    assessmentInvitedAt: ts('assessment_invited_at'),
  },
  (t) => [
    unique().on(t.candidateId, t.jobPostingId),
    index().on(t.jobPostingId, t.status),
    index().on(t.status, t.statusChangedAt),
  ],
);

export const decisions = pipeline.table(
  'decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id),
    stage: text('stage').notNull(),
    outcome: text('outcome').notNull(),
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    reason: text('reason'),
    aiBand: text('ai_band'),
    isOverride: boolean('is_override').notNull(),
    decidedAt: ts('decided_at').notNull(),
  },
  (t) => [
    index().on(t.applicationId),
    // The daily audit draw scans by day.
    index().on(t.decidedAt),
    // Only a person can record a final selection outcome (03 §F).
    check(
      'decisions_human_final',
      sql`${t.actorType} = 'human' OR ${t.outcome} IN ('advance', 'borderline', 'decline')`,
    ),
  ],
);

/** One request per application and stage: a second ask returns the first (DEC-04). */
export const reviewRequests = pipeline.table(
  'review_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id),
    stage: text('stage').notNull(),
    message: text('message').notNull(),
    status: text('status').$type<'open' | 'upheld' | 'overturned'>().notNull().default('open'),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    decisionReason: text('decision_reason'),
  },
  (t) => [
    unique().on(t.applicationId, t.stage),
    index().on(t.status, t.requestedAt),
    check('review_requests_stage', sql`${t.stage} IN ('screening', 'assessment')`),
    check('review_requests_status', sql`${t.status} IN ('open', 'upheld', 'overturned')`),
  ],
);

/** One decision picked for the daily blind audit. A review sets the four review columns together. */
export const auditSamples = pipeline.table(
  'audit_samples',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // UNIQUE: drawing the same day twice adds nothing.
    decisionId: uuid('decision_id')
      .notNull()
      .unique()
      .references(() => decisions.id),
    jobPostingId: uuid('job_posting_id').notNull(),
    stage: text('stage').notNull(),
    sampleDay: date('sample_day').notNull(),
    drawnAt: ts('drawn_at').notNull().defaultNow(),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    agree: boolean('agree'),
    reason: text('reason'),
    reinstated: boolean('reinstated').notNull().default(false),
  },
  (t) => [
    index().on(t.jobPostingId, t.stage, t.reviewedAt),
    // The pending-sample list.
    index()
      .on(t.drawnAt, t.id)
      .where(sql`${t.reviewedAt} IS NULL`),
    check(
      'audit_samples_review_complete',
      sql`(${t.reviewedAt} IS NULL) = (${t.reviewedBy} IS NULL) AND (${t.reviewedAt} IS NULL) = (${t.agree} IS NULL)`,
    ),
  ],
);
