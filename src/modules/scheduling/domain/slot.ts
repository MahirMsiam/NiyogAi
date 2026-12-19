export type TimeRange = { startsAt: Date; endsAt: Date };

/** Half-open ranges: a slot that starts when another ends does not overlap it. */
export const overlaps = (a: TimeRange, b: TimeRange): boolean =>
  a.startsAt < b.endsAt && b.startsAt < a.endsAt;

export const RESCHEDULE_NOTICE_MS = 24 * 60 * 60 * 1000;

/** A candidate may move a booking once, and only while the slot is at least 24 hours away. */
export const canReschedule = (now: Date, startsAt: Date, rescheduleCount: number): boolean =>
  rescheduleCount < 1 && startsAt.getTime() - now.getTime() >= RESCHEDULE_NOTICE_MS;

/** Scores and the outcome (and a no-show) can only be recorded once the viva has started. */
export const hasStarted = (now: Date, startsAt: Date): boolean => now >= startsAt;
