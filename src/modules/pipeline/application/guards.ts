import type { Tx } from '@/shared/db/client';
import type { Actor, Result } from '@/shared/kernel';
import type { GuardedEvent } from '../domain/guards';
import type { TransitionEvent } from '../domain/transitions';

/** Runs inside the transition's transaction, after the application row is locked. */
export type TransitionGuard = (
  tx: Tx,
  ctx: { applicationId: string; event: TransitionEvent; actor: Actor },
) => Promise<Result<void>>;

export type GuardRegistry = {
  register(event: GuardedEvent, guard: TransitionGuard): void;
  get(event: TransitionEvent): TransitionGuard | undefined;
};

export function createGuardRegistry(): GuardRegistry {
  const guards = new Map<TransitionEvent, TransitionGuard>();
  return {
    register: (event, guard) => {
      if (guards.has(event)) throw new Error(`A guard is already registered for ${event}`);
      guards.set(event, guard);
    },
    get: (event) => guards.get(event),
  };
}

/** For callers that never make a guarded decision: any guarded event is refused. */
export const NO_GUARDS: GuardRegistry = {
  register: () => {
    throw new Error('NO_GUARDS cannot take guards');
  },
  get: () => undefined,
};
