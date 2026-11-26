import { primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { platform } from '@/shared/db/schemas';

export const processedEvents = platform.table(
  'processed_events',
  {
    eventId: uuid('event_id').notNull(),
    handler: text('handler').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.handler] })],
);
