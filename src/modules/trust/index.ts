export {
  createPauses,
  type PauseReason,
  type PauseStage,
  type PauseView,
  type Pauses,
} from './application/pauses';
export { createFairness, type Fairness, type FairnessStage } from './application/fairness';
export { DIMENSIONS, type Comparison, type Dimension, type GroupLine } from './domain/fairness';
/** What a scoring module needs: pass its would-be band through `gateBand` inside its own transaction. */
export type DeclinePausePort = Pick<import('./application/pauses').Pauses, 'isActive' | 'gateBand'>;
export { createGroups, groupInput, type Groups } from './application/groups';
export { createAnalytics, type Analytics } from './application/analytics';
export type { FunnelRow } from './domain/funnel';
