import type { LlmPort, SttPort } from '@/shared/ai';
import type { Db } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { createCaps } from './application/caps';
import { createPractice, type PracticeLimits } from './application/practice';
import { createPurge } from './application/purge';

/** Assistant, knowledge base and practice mode. Shared pieces so far: daily caps and the purge job. */
export function createAssistant(deps: {
  db: Db;
  clock: Clock;
  llm: LlmPort;
  stt: SttPort;
  practiceLimits: PracticeLimits;
}) {
  const purge = createPurge(deps);
  const caps = createCaps(deps.db);
  return {
    caps,
    practice: createPractice({ ...deps, caps, limits: deps.practiceLimits }),
    purgeExpired: purge.purgeExpired,
    register: (runtime: JobsRuntime): void => {
      purge.register(runtime);
    },
  };
}
export type Assistant = ReturnType<typeof createAssistant>;
export type { CapKind, CapLimits, CapWho } from './application/caps';
export type { AnswerResult, PracticeLimits, SessionView, StartResult } from './application/practice';
export { PRACTICE_FAMILIES, PRACTICE_RUBRIC, type PracticeFamily } from './domain/practice';
