import type { Jobs } from '@/modules/jobs';
import { applyToJob, reuploadCv, type ApplyDeps } from './application/apply';
import { applicationQueries } from './application/queries';
import { transition } from './application/transition';

export function createPipeline(
  deps: Omit<ApplyDeps, 'jobs'> & { jobs: Pick<Jobs, 'getJobForApplication' | 'getJobTitles' | 'lockRules'> },
) {
  return {
    apply: applyToJob(deps),
    reuploadCv: reuploadCv(deps),
    transition: transition(deps),
    ...applicationQueries(deps),
  };
}

export type Pipeline = ReturnType<typeof createPipeline>;
export { MAX_CV_BYTES } from './application/cv';
export { applicationForm, CONSENT_VERSIONS, DISTRICTS, type ApplicationForm } from './application/form';
export type { MyApplication } from './application/queries';
export type { TransitionCommand } from './application/transition';
export type { NextStep } from './domain/application';
export type { ApplicationStatus } from './domain/status';
export type { TransitionEvent } from './domain/transitions';
