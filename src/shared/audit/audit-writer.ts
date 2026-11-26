import { desc, sql } from 'drizzle-orm';
import type { Actor, Clock } from '@/shared/kernel';
import type { Tx } from '@/shared/db/client';
import { auditLog } from './schema';
import { entryHash, GENESIS_HASH } from './hash';

/** Arbitrary constant identifying the audit-append advisory lock. */
const AUDIT_LOCK_KEY = 727001;

export type AuditEntryInput = {
  actor: Actor;
  action: string;
  entityType: string;
  entityId: string;
  /** IDs and non-sensitive values only — never PII (PRD TRU-02). */
  data?: Record<string, unknown>;
};

export interface AuditWriter {
  append(tx: Tx, e: AuditEntryInput): Promise<{ seq: bigint; hash: string }>;
}

export function createAuditWriter(clock: Clock): AuditWriter {
  return {
    async append(tx, e) {
      // Transaction-scoped lock serialises appends so the chain stays linear; released at commit/rollback.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${AUDIT_LOCK_KEY})`);
      const [last] = await tx
        .select({ seq: auditLog.seq, hash: auditLog.hash })
        .from(auditLog)
        .orderBy(desc(auditLog.seq))
        .limit(1);
      const fields = {
        seq: (last?.seq ?? 0n) + 1n,
        occurredAt: clock.now(),
        actorType: e.actor.type,
        actorId: e.actor.id,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
        data: e.data ?? {},
      };
      const prevHash = last?.hash ?? GENESIS_HASH;
      const hash = entryHash(prevHash, fields);
      await tx.insert(auditLog).values({ ...fields, prevHash, hash });
      return { seq: fields.seq, hash };
    },
  };
}
