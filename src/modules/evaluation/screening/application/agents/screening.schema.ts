import { z } from 'zod';
import type { RedactedText } from '../../domain/redact';
import { verifyEvidence } from '../../domain/score';

/** Output of agent A1 (04 §3). */
export const ScreeningFitOutput = z.object({
  criteria: z.array(
    z.object({
      id: z.string(),
      rating: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      evidence: z.array(z.string().max(600)).max(3),
      reason: z.string().max(1000),
    }),
  ),
  insufficientInformation: z.boolean(),
  instructionLikeContentDetected: z.boolean(),
});

/**
 * Adds the checks that need the request. A failure here is invalid output, so the gateway makes
 * its one repair attempt and the job then retries.
 */
export const screeningOutputFor = (criterionIds: string[], cv: RedactedText) =>
  ScreeningFitOutput.refine(
    (o) =>
      o.criteria.length === criterionIds.length &&
      criterionIds.every((id) => o.criteria.some((c) => c.id === id)),
    'criteria must match the rubric',
  ).refine((o) => verifyEvidence(o, cv).valid, 'evidence must quote the CV');
