import type { HandlerOptions, JobsRuntime } from '@/shared/jobs';
import { accommodationsService } from './assessment/application/accommodations';
import { assessmentAttemptsService, type AssessmentDeps } from './assessment/application/attempts';
import { assessmentScoring } from './assessment/application/score';
import { assessmentAudioService, type AudioDeps } from './assessment/application/audio';
import { feedbackService, type FeedbackDeps } from './feedback/application/feedback';
import { screening, type ScreenDeps } from './screening/application/screen';

export function createEvaluation(deps: ScreenDeps & AssessmentDeps & FeedbackDeps & Pick<AudioDeps, 'stt'>) {
  const { screen, giveUp } = screening(deps);
  const scoring = assessmentScoring(deps);
  const { onEvent, retryTimer, ...assessment } = assessmentAttemptsService(deps);
  const { onDeclined, giveUp: feedbackGiveUp, getForUser } = feedbackService(deps);
  const { putAudio, transcribe } = assessmentAudioService(deps);
  return {
    assessment: { ...assessment, putAudio },
    feedback: { getForUser },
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
      runtime.onDeadLetter('evaluation.assessment', retryTimer);
      runtime.registerHandler(
        'evaluation.score-assessment',
        ['AssessmentSubmitted', 'AudioTranscribed', 'AssessmentScoringDeferred'],
        scoring.score,
        { concurrency: 2, ...opts },
      );
      runtime.onDeadLetter('evaluation.score-assessment', scoring.giveUp);
      runtime.registerHandler('evaluation.feedback', ['ApplicationTransitioned'], onDeclined, opts);
      runtime.onDeadLetter('evaluation.feedback', feedbackGiveUp);
      // One at a time: the provider allows 20 requests a minute (ADR-007).
      runtime.registerHandler(
        'evaluation.transcribe',
        ['AudioUploaded', 'AudioTranscriptionDeferred'],
        transcribe,
        { concurrency: 1, ...opts },
      );
      // A recording that never transcribes sends the application to a person, never a decline (04 §A1).
      runtime.onDeadLetter('evaluation.transcribe', scoring.giveUp);
    },
  };
}

export type Evaluation = ReturnType<typeof createEvaluation>;
export type Assessment = Evaluation['assessment'];
export { screenings, type ReviewReason } from './screening/infrastructure/schema';
export type { RedactedText } from './screening/domain/redact';
export { createAssessmentReader } from './assessment/application/reader';
export type { AccommodationItem, AccommodationStatus } from './assessment/application/accommodations';
export { createAssessmentSummaries } from './assessment/application/summaries';
export { createScreeningSummaries } from './screening/application/summaries';
export { createScreeningReader } from './screening/application/reader';
export {
  MAX_WRITTEN_WORDS,
  VOICE_GRACE_MS,
  type Answer,
  type Overview,
  type SavePatch,
  type StageState,
  type StageView,
} from './assessment/application/attempts';
export { STAGE_MINUTES, type Stage } from './assessment/domain/timer';
export { MAX_AUDIO_BYTES, sniffAudio } from './assessment/application/audio';
export type { AssessmentReviewReason } from './assessment/infrastructure/schema';
export type { FeedbackReport } from './feedback/domain/template-report';
export type { FeedbackStage } from './feedback/infrastructure/schema';
