import { asc, gt } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { auditLog } from './schema';
import { entryHash, GENESIS_HASH } from './hash';

export type ChainStatus =
  { intact: true; count: number; lastSeq: bigint; lastHash: string } | { intact: false; firstBadSeq: bigint };

const BATCH = 1000;

/** Recomputes the whole chain in seq order; detects edits, deletions and reordering. */
export async function verifyChain(db: Db): Promise<ChainStatus> {
  let prevHash = GENESIS_HASH;
  let expectedSeq = 1n;
  let count = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(auditLog)
      .where(gt(auditLog.seq, expectedSeq - 1n))
      .orderBy(asc(auditLog.seq))
      .limit(BATCH);
    for (const r of rows) {
      const { prevHash: storedPrev, hash, ...fields } = r;
      if (r.seq !== expectedSeq || storedPrev !== prevHash || entryHash(prevHash, fields) !== hash) {
        return { intact: false, firstBadSeq: r.seq };
      }
      prevHash = hash;
      expectedSeq += 1n;
      count += 1;
    }
    if (rows.length < BATCH) return { intact: true, count, lastSeq: expectedSeq - 1n, lastHash: prevHash };
  }
}
