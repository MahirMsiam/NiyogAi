import type { Band } from '@/shared/kernel';
import { bandFor } from '../../screening/domain/band';
import { computeFitScore, type Rating, type Rubric } from '../../screening/domain/score';
import { combine, type StageWeights } from './combine';
import type { Stage } from './timer';

export type ReviewReason = 'borderline' | 'shadow_mode' | 'incomplete' | 'ai_unavailable' | 'decline_paused';

/** Mean of the per-answer rubric scores (0-100). An answer the model did not return counts 0. */
export function stageScore(
  expected: { id: string; rubric: Rubric }[],
  scored: { id: string; criteria: { id: string; rating: Rating }[] }[],
): number {
  if (expected.length === 0) return 0;
  const sum = expected.reduce((s, e) => {
    const a = scored.find((x) => x.id === e.id);
    return s + (a ? computeFitScore(a.criteria, e.rubric) : 0);
  }, 0);
  return Math.round(sum / expected.length);
}

export type AssessmentOutcome = {
  combined: number | null;
  aiBand: Band | null;
  /** 'borderline' means a person decides (assessment_review). */
  band: Band;
  reviewReason: ReviewReason | null;
};

/**
 * Combines the stages and bands them. A person decides whenever the AI is unavailable, the
 * assessment is incomplete (D1) or the purposes are in shadow mode (D7): never an automatic decline.
 */
export function assessmentOutcome(i: {
  scores: Record<Stage, number> | null;
  weights: StageWeights;
  thresholds: { advanceMin: number; declineBelow: number };
  incomplete: boolean;
  shadow: boolean;
}): AssessmentOutcome {
  if (!i.scores) return { combined: null, aiBand: null, band: 'borderline', reviewReason: 'ai_unavailable' };
  const combined = combine(i.scores, i.weights);
  const aiBand = bandFor(combined, i.thresholds);
  if (i.incomplete) return { combined, aiBand, band: 'borderline', reviewReason: 'incomplete' };
  if (i.shadow) return { combined, aiBand, band: 'borderline', reviewReason: 'shadow_mode' };
  return { combined, aiBand, band: aiBand, reviewReason: aiBand === 'borderline' ? 'borderline' : null };
}
