import { bigint, char, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { trust } from '@/shared/db/schemas';

export const auditLog = trust.table('audit_log', {
  seq: bigint('seq', { mode: 'bigint' }).primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'date' }).notNull(),
  actorType: text('actor_type').notNull(),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  prevHash: char('prev_hash', { length: 64 }).notNull(),
  hash: char('hash', { length: 64 }).notNull().unique(),
});
