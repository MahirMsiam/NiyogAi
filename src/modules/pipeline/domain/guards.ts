import type { TransitionEvent } from './transitions';

/** Human viva decisions. Each needs a registered guard before the pipeline will apply it. */
export const GUARDED_EVENTS = [
  'complete_viva',
  'select_candidate',
  'reject_candidate',
  'record_no_show',
] as const;
export type GuardedEvent = (typeof GUARDED_EVENTS)[number];

export const isGuardedEvent = (event: TransitionEvent): event is GuardedEvent =>
  (GUARDED_EVENTS as readonly string[]).includes(event);
