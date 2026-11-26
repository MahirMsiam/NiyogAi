import { jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { notify } from '@/shared/db/schemas';

export const emails = notify.table('emails', {
  id: uuid('id').primaryKey().defaultRandom(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  to: text('to').notNull(),
  template: text('template').notNull(),
  locale: text('locale').notNull(),
  data: jsonb('data').$type<Record<string, string>>().notNull().default({}),
  status: text('status', { enum: ['pending', 'sent', 'suppressed'] })
    .notNull()
    .default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
});
