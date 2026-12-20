import { and, eq, inArray, isNull, lte } from 'drizzle-orm';
import { withTx, type Tx } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { documents, employees } from '../infrastructure/schema';
import { purgeNid } from './documents';
import { dhakaDate, type OnboardingDeps } from './drafting';

const DAY = 86_400_000;
/** The NID number and scan are kept this long after the joining date (design D4). */
export const NID_RETENTION_DAYS = 90;

/** Deletes the NID number and scan 90 days after joining. The last four digits, the status and certificates stay. */
export function createRetention(deps: OnboardingDeps) {
  /** Day 90 itself is included: a person who joined on 15 January is purged on 15 April (Asia/Dhaka). */
  async function purgeExpired(tx: Tx): Promise<number> {
    const cutoff = dhakaDate(new Date(deps.clock.now().getTime() - NID_RETENTION_DAYS * DAY));
    const joined = tx.select({ id: employees.id }).from(employees).where(lte(employees.joiningDate, cutoff));
    // A replaced row was already purged, so `nid_purged_at` is the one test for "nothing left to delete".
    const due = await tx
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.type, 'nid'),
          isNull(documents.nidPurgedAt),
          // A pending or unresolved row is still waiting on verification or HR, which need the scan.
          inArray(documents.status, ['verified', 'accepted']),
          inArray(documents.employeeId, joined),
        ),
      )
      .for('update');
    for (const d of due) {
      await purgeNid(tx, deps, d);
      await deps.audit.append(tx, {
        actor: SYSTEM,
        action: 'document.purged',
        entityType: 'document',
        entityId: d.id,
        data: { documentId: d.id, employeeId: d.employeeId },
      });
    }
    return due.length;
  }

  return {
    purgeExpired: () => withTx(deps.db, purgeExpired),
    register(runtime: JobsRuntime): void {
      // Idempotent: a second tick finds nothing left to purge.
      runtime.registerCron('onboarding.document-retention', '30 0 * * *', 'Asia/Dhaka', (_firedAt, tx) =>
        purgeExpired(tx).then(() => undefined),
      );
    },
  };
}
