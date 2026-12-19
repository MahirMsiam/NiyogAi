import { jsonb, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { evaluation } from '@/shared/db/schemas';
import type { FeedbackReport } from '../domain/template-report';

export type FeedbackStage = 'screening' | 'assessment';

/** One report per application and stage. The content is built from rubric bands only, never from answers. */
export const feedbackReports = evaluation.table(
  'feedback_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id').notNull(),
    stage: text('stage').$type<FeedbackStage>().notNull(),
    report: jsonb('report').$type<FeedbackReport>().notNull(),
    source: text('source').$type<FeedbackReport['source']>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.applicationId, t.stage)],
);
