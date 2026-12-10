import type { HandlerOptions, JobsRuntime } from '@/shared/jobs';
import { screening, type ScreenDeps } from './screening/application/screen';

export function createEvaluation(deps: ScreenDeps) {
  const { screen, giveUp } = screening(deps);
  return {
    register(runtime: JobsRuntime, opts?: HandlerOptions): void {
      runtime.registerHandler(
        'evaluation.screen',
        ['ApplicationSubmitted', 'ApplicationTransitioned', 'ScreeningDeferred'],
        screen,
        { concurrency: 2, ...opts },
      );
      runtime.onDeadLetter('evaluation.screen', giveUp);
    },
  };
}

export type Evaluation = ReturnType<typeof createEvaluation>;
export { screenings, type ReviewReason } from './screening/infrastructure/schema';
export type { RedactedText } from './screening/domain/redact';
export { createScreeningReader } from './screening/application/reader';
