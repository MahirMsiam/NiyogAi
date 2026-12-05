import { sql } from 'drizzle-orm';
import { check, customType, integer, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { storage } from '@/shared/db/schemas';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const files = storage.table(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerModule: text('owner_module').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('files_size_max', sql`${t.size} <= 5242880 AND ${t.size} = octet_length(${t.bytes})`)],
);
