import type { ApplicationStatus } from './status';

export type NextStep = 'wait_screening' | 'reupload_cv' | 'under_review' | 'start_assessment' | 'none';

const NEXT: Partial<Record<ApplicationStatus, NextStep>> = {
  submitted: 'wait_screening',
  screening: 'wait_screening',
  needs_text_cv: 'reupload_cv',
  screen_review: 'under_review',
  assessment_review: 'under_review',
  assessment_invited: 'start_assessment',
  assessment_in_progress: 'start_assessment',
};

export const nextStepFor = (s: ApplicationStatus): NextStep => NEXT[s] ?? 'none';
