import { inArray } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { assessmentResults } from '../infrastructure/schema';

/** The queue-row fields of many assessment results in one query. */
export const createAssessmentSummaries = (db: Db) => async (ids: string[]) => {
  const rows = ids.length
    ? await db
        .select({
          id: assessmentResults.applicationId,
          aiBand: assessmentResults.aiBand,
          score: assessmentResults.combined,
          reviewReason: assessmentResults.reviewReason,
        })
        .from(assessmentResults)
        .where(inArray(assessmentResults.applicationId, ids))
    : [];
  return new Map(rows.map((r) => [r.id, r]));
};
