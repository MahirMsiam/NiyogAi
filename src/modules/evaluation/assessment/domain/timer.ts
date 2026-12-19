export type Stage = 1 | 2 | 3;

export const STAGE_MINUTES: Record<Stage, number> = { 1: 20, 2: 25, 3: 20 };

export const deadlineFor = (stage: Stage, startedAt: Date): Date =>
  new Date(startedAt.getTime() + STAGE_MINUTES[stage] * 60_000);

/** Closed at the deadline itself, or at the end of the grace period if one is given. */
export const isOpen = (deadlineAt: Date, now: Date, graceMs = 0): boolean =>
  now.getTime() < deadlineAt.getTime() + graceMs;
