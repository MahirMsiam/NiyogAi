import type { HandlerOptions, JobsRuntime } from '@/shared/jobs';
import { assessmentAttemptsService, type AssessmentDeps } from './assessment/application/attempts';
import { assessmentScoring } from './assessment/application/score';
import { feedbackService, type FeedbackDeps } from './feedback/application/feedback';
import { screening, type ScreenDeps } from './screening/application/screen';

export function createEvaluation(deps: ScreenDeps & AssessmentDeps & FeedbackDeps) {
  const { screen, giveUp } = screening(deps);
  const scoring = assessmentScoring(deps);
  const { onEvent, ...assessment } = assessmentAttemptsService(deps);
  const { onDeclined, giveUp: feedbackGiveUp, getForUser } = feedbackService(deps);
  return {
    assessment,
    feedback: { getForUser },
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
      runtime.registerHandler(
        'evaluation.score-assessment',
        ['AssessmentSubmitted', 'AudioTranscribed', 'AssessmentScoringDeferred'],
        scoring.score,
        { concurrency: 2, ...opts },
      );
      runtime.onDeadLetter('evaluation.score-assessment', scoring.giveUp);
      runtime.registerHandler('evaluation.feedback', ['ApplicationTransitioned'], onDeclined, opts);
      runtime.onDeadLetter('evaluation.feedback', feedbackGiveUp);
    },
  };
}

export type Evaluation = ReturnType<typeof createEvaluation>;
export { screenings, type ReviewReason } from './screening/infrastructure/schema';
export type { RedactedText } from './screening/domain/redact';
export { createScreeningReader } from './screening/application/reader';
export {
  MAX_WRITTEN_WORDS,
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
export type { FeedbackReport } from './feedback/domain/template-report';
export type { FeedbackStage } from './feedback/infrastructure/schema';
