import { boolean, integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Band } from '@/shared/kernel';
import { evaluation } from '@/shared/db/schemas';

export type ReviewReason = 'borderline' | 'shadow_mode' | 'ai_unavailable' | 'decline_paused';

/**
 * One row per application. The AI columns stay null when no AI scored it (ineligible, or the
 * provider never answered). `redacted_text` is CV content: retention must delete it.
 */
export const screenings = evaluation.table('screenings', {
  applicationId: uuid('application_id').primaryKey(),
  redactedText: text('redacted_text'),
  profile: jsonb('profile'),
  eligibility: jsonb('eligibility'),
  fitScore: integer('fit_score'),
  reasons: jsonb('reasons'),
  aiBand: text('ai_band').$type<Band>(),
  band: text('band').$type<Band>(),
  reviewReason: text('review_reason').$type<ReviewReason>(),
  injectionFlag: boolean('injection_flag').notNull().default(false),
  model: text('model'),
  provider: text('provider'),
  promptVersion: text('prompt_version'),
  inputHash: text('input_hash'),
  aiCallId: uuid('ai_call_id'),
  completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
});
