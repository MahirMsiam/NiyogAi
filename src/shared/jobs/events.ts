import { type Actor, type Clock, newId } from '@/shared/kernel';
import { getCorrelationId } from '@/shared/observability/request-context';

export type DomainEvent<T = unknown> = {
  id: string;
  type: string;
  version: 1;
  occurredAt: string;
  actor: Actor;
  correlationId: string;
  /** IDs and non-sensitive values only. */
  payload: T;
};

export const makeEvent = <T>(type: string, actor: Actor, payload: T, clock: Clock): DomainEvent<T> => ({
  id: newId(),
  type,
  version: 1,
  occurredAt: clock.now().toISOString(),
  actor,
  correlationId: getCorrelationId(),
  payload,
});
