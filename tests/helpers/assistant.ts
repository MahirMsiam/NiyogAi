import { sql } from 'drizzle-orm';
import { createAssistant } from '@/modules/assistant';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import { fixedClock } from '@/shared/kernel';
import { sessionUser, U } from './onboarding';
import type { TestDb } from './db';

export const ADMIN = sessionUser(U(3), 'hr_admin');
export const clock = fixedClock('2026-12-21T10:00:00.000Z');

/** The assistant module over a test database; `audit` can be swapped to force a failure inside a transaction. */
export function buildAssistant(t: TestDb, over: { audit?: AuditWriter; minScore?: number } = {}) {
  return createAssistant({
    db: t.db,
    clock,
    audit: over.audit ?? createAuditWriter(clock),
    minScore: over.minScore ?? 0.3,
  });
}

export const resetKnowledge = (t: TestDb) => t.db.execute(sql`DELETE FROM assistant.knowledge_documents`);
