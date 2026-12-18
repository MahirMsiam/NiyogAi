import { integer, jsonb, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { Band } from '@/shared/kernel';
import { evaluation } from '@/shared/db/schemas';

/** Why a person, not the AI, decides this assessment. */
export type AssessmentReviewReason =
  'borderline' | 'shadow_mode' | 'ai_unavailable' | 'incomplete' | 'decline_paused';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });

export const assessmentAttempts = evaluation.table(
  'assessment_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id').notNull(),
    stage: integer('stage').$type<1 | 2 | 3>().notNull(),
    status: text('status', { enum: ['in_progress', 'submitted'] })
      .notNull()
      .default('in_progress'),
    /** The drawn questions, in the order shown. */
    questionIds: jsonb('question_ids').$type<string[]>().notNull(),
    startedAt: ts('started_at').notNull(),
    deadlineAt: ts('deadline_at').notNull(),
    submittedAt: ts('submitted_at'),
    integrity: jsonb('integrity').$type<Record<string, unknown>>().notNull().default({}),
    score: integer('score'),
    scoreMeta: jsonb('score_meta'),
  },
  (t) => [unique().on(t.applicationId, t.stage)],
);

/** `answer_text`, `transcript` and the audio file are candidate content: retention must delete them. */
export const responses = evaluation.table(
  'responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => assessmentAttempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id').notNull(),
    choice: integer('choice'),
    answerText: text('answer_text'),
    audioFileId: uuid('audio_file_id'),
    transcript: text('transcript'),
    status: text('status', { enum: ['saved', 'received', 'transcribed', 'no_speech'] })
      .notNull()
      .default('saved'),
    evidence: jsonb('evidence'),
  },
  (t) => [unique().on(t.attemptId, t.questionId)],
);

/** One row per application, once the whole assessment is scored. */
export const assessmentResults = evaluation.table('assessment_results', {
  applicationId: uuid('application_id').primaryKey(),
  combined: integer('combined'),
  aiBand: text('ai_band').$type<Band>(),
  band: text('band').$type<Band>(),
  reviewReason: text('review_reason').$type<AssessmentReviewReason>(),
  completedAt: ts('completed_at'),
});

/** A candidate's request to answer stage 3 in writing. `note` is candidate content: retention must delete it. */
export const accommodations = evaluation.table('accommodations', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id').notNull().unique(),
  note: text('note').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] })
    .notNull()
    .default('pending'),
  requestedAt: ts('requested_at').notNull(),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  reason: text('reason'),
  /** The assessment window closes no earlier than this (D3). */
  extendedUntil: ts('extended_until'),
});
