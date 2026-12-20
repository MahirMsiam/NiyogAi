import type { Db } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { createCaps } from './application/caps';
import { createPurge } from './application/purge';

/** Assistant, knowledge base and practice mode. Shared pieces so far: daily caps and the purge job. */
export function createAssistant(deps: { db: Db; clock: Clock }) {
  const purge = createPurge(deps);
  return {
    caps: createCaps(deps.db),
    purgeExpired: purge.purgeExpired,
    register: (runtime: JobsRuntime): void => {
      purge.register(runtime);
    },
  };
}
export type Assistant = ReturnType<typeof createAssistant>;
export type { CapKind, CapLimits, CapWho } from './application/caps';
