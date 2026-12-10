import { eq } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { screenings } from '../infrastructure/schema';

/** Lets staff screens read a screening result without importing this module's tables. */
export const createScreeningReader = (db: Db) => async (applicationId: string) => {
  const [row] = await db
    .select({
      redactedText: screenings.redactedText,
      eligibility: screenings.eligibility,
      reasons: screenings.reasons,
      fitScore: screenings.fitScore,
      aiBand: screenings.aiBand,
      reviewReason: screenings.reviewReason,
      injectionFlag: screenings.injectionFlag,
    })
    .from(screenings)
    .where(eq(screenings.applicationId, applicationId));
  return row ?? null;
};
