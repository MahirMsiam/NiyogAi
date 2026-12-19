import type { Stage } from './timer';

/** Structural copy of the job config type: domain code imports only the kernel. Percentages summing to 100. */
export type StageWeights = { s1: number; s2: number; s3: number };

export const combine = (scores: Record<Stage, number>, w: StageWeights): number =>
  Math.round((scores[1] * w.s1 + scores[2] * w.s2 + scores[3] * w.s3) / 100);
