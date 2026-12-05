import { integer, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { platform } from '@/shared/db/schemas';

export const idempotencyKeys = platform.table(
  'idempotency_keys',
  {
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    status: integer('status').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);
