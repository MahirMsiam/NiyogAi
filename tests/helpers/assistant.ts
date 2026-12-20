import { sql } from 'drizzle-orm';
import { createAssistant } from '@/modules/assistant';
import type { LlmPort, SttPort } from '@/shared/ai';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { fixedClock } from '@/shared/kernel';
import { sessionUser, U } from './onboarding';
import type { TestDb } from './db';

export const ADMIN = sessionUser(U(3), 'hr_admin');
export const clock = fixedClock('2026-12-21T10:00:00.000Z');

/** The assistant module over a test database; `audit` can be swapped to force a failure inside a transaction. */
export function buildAssistant(
  t: TestDb,
  over: Partial<
    Pick<Parameters<typeof createAssistant>[0], 'llm' | 'pipeline' | 'limits' | 'appEnv' | 'hrContact'>
  > & {
    audit?: AuditWriter;
    minScore?: number;
  } = {},
) {
  return createAssistant({
    db: t.db,
    clock,
    audit: over.audit ?? createAuditWriter(clock),
    minScore: over.minScore ?? 0.3,
    // Without an override the model is never reached: a test that needs it passes its own.
    llm:
      over.llm ??
      ({
        complete: async () => {
          throw new Error('No model in this test');
        },
      } as LlmPort),
    // The chat tests never reach practice.
    stt: {
      transcribe: async () => {
        throw new Error('No speech-to-text in this test');
      },
    } as unknown as SttPort,
    practiceLimits: { userDaily: 2, globalDaily: 200 },
    pipeline: over.pipeline ?? { getApplicationsForUser: async () => [] },
    limits: over.limits ?? { user: 20, ip: 10, pub: 30, global: 120 },
    hrContact: over.hrContact ?? 'hr@shapla.invalid',
    appEnv: over.appEnv ?? 'test',
  });
}

export const resetKnowledge = (t: TestDb) => t.db.execute(sql`DELETE FROM assistant.knowledge_documents`);
