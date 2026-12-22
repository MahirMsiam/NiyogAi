import type { Jobs } from '@/modules/jobs';
import { applyToJob, reuploadCv, type ApplyDeps } from './application/apply';
import { applicationQueries } from './application/queries';
import { createGuardRegistry } from './application/guards';
import { transition, transitionInTx, type TransitionCommand } from './application/transition';
import type { Tx } from '@/shared/db/client';

export function createPipeline(
  deps: Omit<ApplyDeps, 'jobs'> & { jobs: Pick<Jobs, 'getJobForApplication' | 'getJobTitles' | 'lockRules'> },
) {
  const guards = createGuardRegistry();
  const full = { ...deps, guards };
  return {
    apply: applyToJob(deps),
    reuploadCv: reuploadCv(deps),
    transition: transition(full),
    /** For another module's transaction; see `transitionInTx` for the ordering rules. */
    transitionInTx: (tx: Tx, cmd: TransitionCommand) => transitionInTx(full, tx, cmd),
    /** Other modules register the checks the viva decisions need; none registered means refused. */
    guards,
    ...applicationQueries(deps),
  };
}

export type Pipeline = ReturnType<typeof createPipeline>;
export { MAX_CV_BYTES } from './application/cv';
export { applicationForm, CONSENT_VERSIONS, DISTRICTS, type ApplicationForm } from './application/form';
export type {
  AssessmentSubject,
  IdentifiedSubject,
  MyApplication,
  ScreeningSubject,
} from './application/queries';
export type { GuardRegistry, TransitionGuard } from './application/guards';
export { ownedApplication } from './application/queries';
export type { TransitionCommand } from './application/transition';
export type { NextStep } from './domain/application';
export { TERMINAL_STATUSES, type ApplicationStatus } from './domain/status';
export type { TransitionEvent } from './domain/transitions';
export {
  staffQueue,
  candidateCode,
  isUuid,
  type BlindQueueItem,
  type BlindReview,
  type ReviewDecision,
  type ScreeningReader,
  type ScreeningView,
} from './application/staff-queue';
export {
  reviewRequestService,
  type ReviewRequestDecision,
  type ReviewRequestItem,
  type ReviewRequestView,
} from './application/review-requests';
export {
  assessmentQueue,
  type AssessmentReader,
  type AssessmentView,
  type BlindAssessmentItem,
  type BlindAssessmentReview,
} from './application/assessment-queue';
export {
  createAuditSampling,
  type AuditQueueItem,
  type AuditReview,
  type AuditReviewedHook,
  type AuditSampleView,
  type AuditSampling,
} from './application/audit-sampling';
export {
  createOversight,
  type OversightStats,
  type OverrideFilter,
  type OverrideItem,
} from './application/oversight';
