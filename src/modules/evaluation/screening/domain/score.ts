import type { RedactedText } from './redact';

export type Rating = 0 | 1 | 2 | 3 | 4;
export type Rubric = { criteria: { id: string; weight: number }[] };

/** Σ (rating / 4) × weight, 0–100. Every rubric criterion must be rated exactly once. */
export function computeFitScore(ratings: { id: string; rating: Rating }[], rubric: Rubric): number {
  const byId = new Map(ratings.map((r) => [r.id, r.rating]));
  const complete =
    ratings.length === rubric.criteria.length &&
    byId.size === ratings.length &&
    rubric.criteria.every((c) => byId.has(c.id));
  if (!complete) throw new Error('Ratings do not match the rubric');
  return Math.round(rubric.criteria.reduce((sum, c) => sum + (byId.get(c.id)! / 4) * c.weight, 0));
}

// A shorter quote would be found in almost any CV.
const MIN_QUOTE = 3;
const flat = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Every quote must be in the CV, and any rating above 0 needs at least one (SCR-04). */
export function verifyEvidence(
  output: { criteria: { id: string; rating: Rating; evidence: string[] }[] },
  redacted: RedactedText,
): { valid: boolean; badCriteria: string[] } {
  const cv = flat(redacted);
  const badCriteria = output.criteria
    .filter(
      (c) =>
        (c.rating > 0 && c.evidence.length === 0) ||
        c.evidence.some((q) => flat(q).length < MIN_QUOTE || !cv.includes(flat(q))),
    )
    .map((c) => c.id);
  return { valid: badCriteria.length === 0, badCriteria };
}
