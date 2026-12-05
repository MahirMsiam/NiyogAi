import { integer, jsonb, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { jobs } from '@/shared/db/schemas';
import type { JobConfig } from '../domain/config';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });

export const positions = jobs.table('positions', {
  id: uuid('id').primaryKey().defaultRandom(),
  titleBn: text('title_bn').notNull(),
  titleEn: text('title_en').notNull(),
  grade: text('grade').notNull(),
  accessLevel: integer('access_level').notNull(),
  salaryMin: integer('salary_min').notNull(),
  salaryMax: integer('salary_max').notNull(),
});

export const jobPostings = jobs.table('job_postings', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  positionId: uuid('position_id')
    .notNull()
    .references(() => positions.id),
  titleBn: text('title_bn').notNull(),
  titleEn: text('title_en').notNull(),
  descriptionBn: text('description_bn').notNull(),
  descriptionEn: text('description_en').notNull(),
  location: text('location').notNull(),
  vacancies: integer('vacancies').notNull(),
  opensAt: ts('opens_at').notNull(),
  closesAt: ts('closes_at').notNull(),
  status: text('status', { enum: ['draft', 'published', 'closed'] })
    .notNull()
    .default('draft'),
  currentConfigVersionId: uuid('current_config_version_id'),
  /** Set by the first application; the configuration cannot change afterwards (PRD JOB-01). */
  rulesLockedAt: ts('rules_locked_at'),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

/** Immutable: a config change always inserts a new version (applications keep theirs). */
export const jobConfigVersions = jobs.table(
  'job_config_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobPostingId: uuid('job_posting_id')
      .notNull()
      .references(() => jobPostings.id),
    versionNo: integer('version_no').notNull(),
    config: jsonb('config').$type<JobConfig>().notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.jobPostingId, t.versionNo)],
);
