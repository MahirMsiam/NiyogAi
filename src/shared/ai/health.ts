import type { Clock } from '@/shared/kernel';

const FAILURES_BEFORE_COOL_OFF = 3;
const COOL_OFF_MS = 60_000;

// shortcut: health lives in memory, so each instance learns on its own; share it when there are several.
export function createHealth(clock: Clock) {
  const state = new Map<string, { failures: number; until: number }>();
  return {
    isHealthy: (id: string) => (state.get(id)?.until ?? 0) <= clock.now().getTime(),
    success: (id: string) => void state.delete(id),
    failure(id: string) {
      const failures = (state.get(id)?.failures ?? 0) + 1;
      const until = failures >= FAILURES_BEFORE_COOL_OFF ? clock.now().getTime() + COOL_OFF_MS : 0;
      state.set(id, { failures, until });
    },
  };
}
