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
    // At most one active pause per job and stage.
    uniqueIndex('decline_pauses_active_uq')
      .on(t.jobPostingId, t.stage)
      .where(sql`${t.liftedAt} IS NULL`),
    check('decline_pauses_stage', sql`${t.stage} IN ('screening', 'assessment')`),
    check('decline_pauses_reason', sql`${t.reason} IN ('audit_agreement', 'adverse_impact')`),
    check(
      'decline_pauses_lift_complete',
      sql`(${t.liftedAt} IS NULL) = (${t.liftedBy} IS NULL) AND (${t.liftedAt} IS NULL) = (${t.liftReason} IS NULL)`,
    ),
  ],
);
