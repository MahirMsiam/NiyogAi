import { inArray } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { screenings } from '../infrastructure/schema';

/** The queue-row fields of many screenings in one query. */
export const createScreeningSummaries = (db: Db) => async (ids: string[]) => {
  const rows = ids.length
    ? await db
        .select({
          id: screenings.applicationId,
          aiBand: screenings.aiBand,
          score: screenings.fitScore,
          reviewReason: screenings.reviewReason,
        })
        .from(screenings)
        .where(inArray(screenings.applicationId, ids))
    : [];
  return new Map(rows.map((r) => [r.id, r]));
};
