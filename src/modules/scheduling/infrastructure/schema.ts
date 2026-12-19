import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { scheduling } from '@/shared/db/schemas';
import type { VivaReport } from '../domain/viva-report';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });

/** A viva slot opened by HR for one job, with its panel and chair. */
export const vivaSlots = scheduling.table(
  'viva_slots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobPostingId: uuid('job_posting_id').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    location: text('location').notNull(),
    room: text('room').notNull(),
    panelUserIds: uuid('panel_user_ids').array().notNull(),
    chairUserId: uuid('chair_user_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('viva_slots_job_start_idx').on(t.jobPostingId, t.startsAt),
    check('viva_slots_chair_in_panel', sql`${t.chairUserId} = ANY(${t.panelUserIds})`),
    check('viva_slots_range', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const bookings = scheduling.table(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => vivaSlots.id),
    applicationId: uuid('application_id').notNull(),
    status: text('status').notNull().default('active'),
    rescheduleCount: integer('reschedule_count').notNull().default(0),
    bookedAt: ts('booked_at').notNull().defaultNow(),
    closedAt: ts('closed_at'),
    /** Set on the no-show booking when HR reopens it; a booking reopens at most once. */
    reopenedAt: ts('reopened_at'),
  },
  (t) => [
    uniqueIndex('bookings_slot_active_uq')
      .on(t.slotId)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex('bookings_application_active_uq')
      .on(t.applicationId)
      .where(sql`${t.status} = 'active'`),
    check('bookings_status', sql`${t.status} IN ('active', 'cancelled', 'no_show', 'completed')`),
  ],
);

/** Append-only (UPDATE and DELETE revoked from the app role in 0022). */
export const panelScores = scheduling.table(
  'panel_scores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    memberId: uuid('member_id').notNull(),
    ratings: jsonb('ratings').notNull(),
    comment: text('comment'),
    recommendation: text('recommendation').notNull(),
    submittedAt: ts('submitted_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('panel_scores_booking_member_uq').on(t.bookingId, t.memberId),
    check('panel_scores_recommendation', sql`${t.recommendation} IN ('advance', 'hold', 'not_advance')`),
  ],
);

/** A report for a candidate who ended `not_selected` or `lapsed`. Drafts wait for HR; one row per application and kind. */
export const vivaFeedback = scheduling.table(
  'viva_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id').notNull(),
    kind: text('kind').notNull(),
    report: jsonb('report').$type<VivaReport>().notNull(),
    status: text('status').notNull().default('draft'),
    releasedBy: uuid('released_by'),
    releasedAt: ts('released_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('viva_feedback_application_kind_uq').on(t.applicationId, t.kind),
    check('viva_feedback_kind', sql`${t.kind} IN ('not_selected', 'lapsed')`),
    check('viva_feedback_status', sql`${t.status} IN ('draft', 'released')`),
    check('viva_feedback_released_at', sql`${t.status} = 'draft' OR ${t.releasedAt} IS NOT NULL`),
    // A lapsed notice waits for HR only after a no-show (D8, D12).
    check(
      'viva_feedback_draft_kind',
      sql`${t.kind} = 'not_selected' OR ${t.status} = 'released' OR coalesce(${t.report}->>'step', '') = 'viva_attendance'`,
    ),
  ],
);
