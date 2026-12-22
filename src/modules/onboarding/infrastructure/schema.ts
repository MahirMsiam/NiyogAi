import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { onboarding } from '@/shared/db/schemas';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });

/** One open offer per application; a withdrawn one makes room for a revised offer. */
export const offers = onboarding.table(
  'offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('draft'),
    salary: integer('salary').notNull(),
    joiningDate: date('joining_date', { mode: 'string' }).notNull(),
    location: text('location').notNull(),
    reportingManagerName: text('reporting_manager_name').notNull(),
    reportingManagerEmail: text('reporting_manager_email').notNull(),
    draftedBy: uuid('drafted_by').notNull(),
    approvedBy: uuid('approved_by'),
    approvedAt: ts('approved_at'),
    expiresAt: ts('expires_at'),
    letterVersion: text('letter_version'),
    letterSha256: text('letter_sha256'),
    acceptedAt: ts('accepted_at'),
    acceptName: text('accept_name'),
    acceptIp: text('accept_ip'),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by'),
    closedReason: text('closed_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('offers_application_open_uq')
      .on(t.applicationId)
      .where(sql`${t.status} <> 'withdrawn'`),
    index('offers_application_idx').on(t.applicationId),
    check(
      'offers_status',
      sql`${t.status} IN ('draft', 'approved', 'accepted', 'declined', 'expired', 'withdrawn')`,
    ),
    check('offers_approver_differs', sql`${t.approvedBy} IS NULL OR ${t.approvedBy} <> ${t.draftedBy}`),
    check(
      'offers_approved_has_approver',
      sql`${t.status} NOT IN ('approved', 'accepted') OR ${t.approvedBy} IS NOT NULL`,
    ),
    check(
      'offers_approved_has_letter',
      sql`${t.status} <> 'approved' OR (${t.letterSha256} IS NOT NULL AND ${t.expiresAt} IS NOT NULL)`,
    ),
    check(
      'offers_accepted_has_name',
      sql`${t.status} <> 'accepted' OR (${t.acceptName} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL)`,
    ),
    check('offers_salary_positive', sql`${t.salary} > 0`),
  ],
);

export const employees = onboarding.table(
  'employees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    applicationId: uuid('application_id').notNull(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => offers.id),
    positionTitle: text('position_title').notNull(),
    accessLevel: integer('access_level').notNull(),
    joiningDate: date('joining_date', { mode: 'string' }).notNull(),
    location: text('location').notNull(),
    reportingManagerName: text('reporting_manager_name').notNull(),
    reportingManagerEmail: text('reporting_manager_email').notNull(),
    /** Set once when the four check-ins are scheduled, so a second `EmployeeCreated` schedules nothing. */
    checkInsScheduledAt: ts('check_ins_scheduled_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('employees_user_uq').on(t.userId),
    uniqueIndex('employees_application_uq').on(t.applicationId),
    uniqueIndex('employees_offer_uq').on(t.offerId),
    check('employees_access_level', sql`${t.accessLevel} BETWEEN 2 AND 5`),
  ],
);

/**
 * Identity and education documents. The NID number and scan are encrypted (AES-256-GCM) and go away on replace
 * and 90 days after joining (`nid_purged_at`); only the last four digits stay. A replaced row is kept for audit.
 */
export const documents = onboarding.table(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    type: text('type').notNull(),
    slot: integer('slot').notNull().default(1),
    status: text('status').notNull().default('pending'),
    fileId: uuid('file_id'),
    fileSha256: text('file_sha256'),
    mime: text('mime').notNull(),
    nidNumberEnc: text('nid_number_enc'),
    nidLast4: text('nid_last4'),
    nidPurgedAt: ts('nid_purged_at'),
    claim: jsonb('claim').notNull().default({}),
    verifier: text('verifier'),
    outcome: text('outcome'),
    outcomeReason: text('outcome_reason'),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    reviewReason: text('review_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('documents_slot_uq')
      .on(t.employeeId, t.type, t.slot)
      .where(sql`${t.status} <> 'replaced'`),
    check('documents_type', sql`${t.type} IN ('nid', 'certificate')`),
    check(
      'documents_status',
      sql`${t.status} IN ('pending', 'verified', 'needs_review', 'accepted', 'replaced')`,
    ),
    check(
      'documents_outcome',
      sql`${t.outcome} IS NULL OR ${t.outcome} IN ('match', 'mismatch', 'unreadable')`,
    ),
    check(
      'documents_slot',
      sql`(${t.type} = 'nid' AND ${t.slot} = 1) OR (${t.type} = 'certificate' AND ${t.slot} BETWEEN 1 AND 3)`,
    ),
    check(
      'documents_nid_number',
      sql`${t.type} <> 'nid' OR (${t.nidLast4} IS NOT NULL AND (${t.nidNumberEnc} IS NOT NULL OR ${t.nidPurgedAt} IS NOT NULL OR ${t.status} = 'replaced'))`,
    ),
    check(
      'documents_nid_file',
      sql`${t.type} <> 'nid' OR ${t.fileId} IS NOT NULL OR ${t.nidPurgedAt} IS NOT NULL OR ${t.status} = 'replaced'`,
    ),
  ],
);

/**
 * Check-ins at days 7, 30, 60 and 90: created open when due, answered once (four answers of 1 to 5), or marked
 * missed. A missed check-in is not a risk signal. The answers are for the employee's own history; no staff route reads them.
 */
export const checkIns = onboarding.table(
  'check_ins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    day: integer('day').notNull(),
    dueAt: ts('due_at').notNull(),
    status: text('status').notNull().default('open'),
    answers: jsonb('answers'),
    score: numeric('score', { precision: 3, scale: 2, mode: 'number' }),
    band: text('band'),
    rulesVersion: text('rules_version'),
    noticeVersion: text('notice_version'),
    answeredAt: ts('answered_at'),
    alertSentAt: ts('alert_sent_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('check_ins_employee_day_uq').on(t.employeeId, t.day),
    check('check_ins_day', sql`${t.day} IN (7, 30, 60, 90)`),
    check('check_ins_status', sql`${t.status} IN ('open', 'answered', 'missed')`),
    check('check_ins_band', sql`${t.band} IS NULL OR ${t.band} IN ('low', 'medium', 'high')`),
    check(
      'check_ins_answered',
      sql`${t.status} <> 'answered' OR (${t.answers} IS NOT NULL AND ${t.score} IS NOT NULL AND ${t.band} IS NOT NULL AND ${t.rulesVersion} IS NOT NULL AND ${t.answeredAt} IS NOT NULL)`,
    ),
    check(
      'check_ins_unanswered_empty',
      sql`${t.status} = 'answered' OR (${t.answers} IS NULL AND ${t.score} IS NULL AND ${t.band} IS NULL)`,
    ),
  ],
);
