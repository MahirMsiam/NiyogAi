export type TimeRange = { startsAt: Date; endsAt: Date };

/** Half-open ranges: a slot that starts when another ends does not overlap it. */
export const overlaps = (a: TimeRange, b: TimeRange): boolean =>
  a.startsAt < b.endsAt && b.startsAt < a.endsAt;
