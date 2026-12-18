import { bigint, date, index, integer, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { ai } from '@/shared/db/schemas';

/** One row per provider attempt (04 §6). Never holds raw input or output text. */
export const aiCalls = ai.table(
  'ai_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    purpose: text('purpose').notNull(),
    provider: text('provider'),
    model: text('model'),
    promptVersion: text('prompt_version').notNull(),
    inputHash: text('input_hash').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    outcome: text('outcome').notNull(),
    jobId: text('job_id'),
    correlationId: text('correlation_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.createdAt)],
);

export const quotaUsage = ai.table(
  'quota_usage',
  {
    providerId: text('provider_id').notNull(),
    /** The date in the provider's reset time zone. */
    day: date('day').notNull(),
    budgetClass: text('budget_class').notNull(),
    requests: integer('requests').notNull(),
    tokens: bigint('tokens', { mode: 'number' }).notNull(),
    /** Speech-to-text only. */
    audioSeconds: integer('audio_seconds').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.day, t.budgetClass] })],
);
