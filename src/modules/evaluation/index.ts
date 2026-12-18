import type { HandlerOptions, JobsRuntime } from '@/shared/jobs';
import { accommodationsService } from './assessment/application/accommodations';
import { assessmentAttemptsService, type AssessmentDeps } from './assessment/application/attempts';
import { screening, type ScreenDeps } from './screening/application/screen';

export function createEvaluation(deps: ScreenDeps & AssessmentDeps) {
  const { screen, giveUp } = screening(deps);
  const { onEvent, ...assessment } = assessmentAttemptsService(deps);
  return {
    assessment,
    accommodations: accommodationsService(deps),
    register(runtime: JobsRuntime, opts?: HandlerOptions): void {
      runtime.registerHandler(
        'evaluation.screen',
        ['ApplicationSubmitted', 'ApplicationTransitioned', 'ScreeningDeferred'],
        screen,
        { concurrency: 2, ...opts },
      );
      runtime.onDeadLetter('evaluation.screen', giveUp);
      runtime.registerHandler(
        'evaluation.assessment',
        ['ApplicationTransitioned', 'AssessmentReminderDue', 'AssessmentWindowClosed', 'StageDeadlinePassed'],
        onEvent,
        opts,
      );
    },
  };
}

export type Evaluation = ReturnType<typeof createEvaluation>;
export { screenings, type ReviewReason } from './screening/infrastructure/schema';
export type { RedactedText } from './screening/domain/redact';
export { createAssessmentReader } from './assessment/application/reader';
export type { AccommodationItem, AccommodationStatus } from './assessment/application/accommodations';
export { createScreeningReader } from './screening/application/reader';
export {
  VOICE_GRACE_MS,
  type Answer,
  type Assessment,
  type Overview,
  type SavePatch,
  type StageState,
  type StageView,
} from './assessment/application/attempts';
export { STAGE_MINUTES, type Stage } from './assessment/domain/timer';
export type { AssessmentReviewReason } from './assessment/infrastructure/schema';
