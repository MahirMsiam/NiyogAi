import { sql } from 'drizzle-orm';
import { check, date, integer, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('employees_user_uq').on(t.userId),
    uniqueIndex('employees_application_uq').on(t.applicationId),
    uniqueIndex('employees_offer_uq').on(t.offerId),
    check('employees_access_level', sql`${t.accessLevel} BETWEEN 2 AND 5`),
  ],
);
