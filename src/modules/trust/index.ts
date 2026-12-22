export {
  createPauses,
  type PauseReason,
  type PauseStage,
  type PauseView,
  type Pauses,
} from './application/pauses';
/** What a scoring module needs: pass its would-be band through `gateBand` inside its own transaction. */
export type DeclinePausePort = Pick<import('./application/pauses').Pauses, 'isActive' | 'gateBand'>;
export {
  createGroups,
  groupInput,
  type GroupInput,
  type GroupMappings,
  type Groups,
} from './application/groups';
