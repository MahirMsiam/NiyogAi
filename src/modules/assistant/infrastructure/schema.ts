import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  date,
  index,
  integer,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { assistant } from '@/shared/db/schemas';

const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'date' });
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/** HR-managed source text. Only published documents have chunks; a level edit unpublishes. */
export const knowledgeDocuments = assistant.table(
  'knowledge_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    lang: text('lang').notNull(),
    body: text('body').notNull(),
    minAccessLevel: integer('min_access_level').notNull(),
    status: text('status').notNull().default('draft'),
    version: integer('version').notNull().default(1),
    publishedBy: uuid('published_by'),
    publishedAt: ts('published_at'),
    updatedBy: uuid('updated_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('knowledge_documents_level', sql`${t.minAccessLevel} BETWEEN 0 AND 5`),
    check('knowledge_documents_lang', sql`${t.lang} IN ('bn', 'en')`),
    check('knowledge_documents_status', sql`${t.status} IN ('draft', 'published')`),
  ],
);

/** Written only by publish; the level is copied so retrieval filters in one table. */
export const chunks = assistant.table(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: 'cascade' }),
    documentVersion: integer('document_version').notNull(),
    minAccessLevel: integer('min_access_level').notNull(),
    lang: text('lang').notNull(),
    content: text('content').notNull(),
    tsv: tsvector('tsv').generatedAlwaysAs(sql`to_tsvector('simple', content)`),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('chunks_level', sql`${t.minAccessLevel} BETWEEN 0 AND 5`),
    index('chunks_level_idx').using('btree', t.minAccessLevel),
    index('chunks_tsv_idx').using('gin', t.tsv),
    index('chunks_content_trgm_idx').using('gin', t.content.op('gin_trgm_ops')),
  ],
);

/** One row per scope, key, Dhaka day and kind; callers increment with a conditional upsert. */
export const usageCounters = assistant.table(
  'usage_counters',
  {
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    kind: text('kind').notNull(),
    n: integer('n').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.key, t.day, t.kind] }),
    check('usage_counters_scope', sql`${t.scope} IN ('user', 'ip', 'public', 'global')`),
    check('usage_counters_kind', sql`${t.kind} IN ('chat', 'practice')`),
  ],
);

/** A signed-in user's chat. Public chat stores nothing, so `mode` is only candidate or employee. */
export const conversations = assistant.table(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    mode: text('mode').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastAt: ts('last_at').notNull().defaultNow(),
  },
  (t) => [
    check('conversations_mode', sql`${t.mode} IN ('candidate', 'employee')`),
    index('conversations_last_at_idx').using('btree', t.lastAt),
  ],
);

/** One turn. `chunkIds` are every source the model was handed for an assistant turn (`status` for the status block). */
export const messages = assistant.table(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    chunkIds: text('chunk_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('messages_role', sql`${t.role} IN ('user', 'assistant')`),
    index('messages_conversation_idx').using('btree', t.conversationId, t.createdAt),
  ],
);
