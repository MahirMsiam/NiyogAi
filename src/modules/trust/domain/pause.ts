export const MIN_SAMPLES = 20;
export const MIN_AGREEMENT = 0.85;

export type AuditOutcome = { agree: boolean; reviewedAt: Date };

/** D6: only samples reviewed after the last lift count, so old disagreements cannot re-trigger a pause. */
export function sinceLastLift<T extends { reviewedAt: Date }>(samples: T[], lastLiftAt: Date | null): T[] {
  return lastLiftAt ? samples.filter((s) => s.reviewedAt > lastLiftAt) : samples;
}

/** Pause automatic declines once enough audited samples disagree too often. */
export function shouldPause(samples: { agree: boolean }[]): boolean {
  if (samples.length < MIN_SAMPLES) return false;
  return samples.filter((s) => s.agree).length / samples.length < MIN_AGREEMENT;
}
