import type { ApplicationStatus } from '@/modules/pipeline';
import type { StatusTone } from '@/ui/StatusBadge';

/** Candidate wording from 02 §2.1. `label` is a key under `status`. */
export const STATUS_VIEW: Record<ApplicationStatus, { tone: StatusTone; label: string; step: number }> = {
  submitted: { tone: 'progress', label: 'progress', step: 0 },
  screening: { tone: 'progress', label: 'progress', step: 1 },
  needs_text_cv: { tone: 'action', label: 'action', step: 1 },
  screen_review: { tone: 'progress', label: 'review', step: 1 },
  assessment_invited: { tone: 'advance', label: 'advance', step: 2 },
  assessment_in_progress: { tone: 'progress', label: 'progress', step: 2 },
  assessment_scoring: { tone: 'progress', label: 'progress', step: 2 },
  assessment_review: { tone: 'progress', label: 'review', step: 2 },
  viva_invited: { tone: 'advance', label: 'advance', step: 3 },
  viva_scheduled: { tone: 'progress', label: 'progress', step: 3 },
  viva_completed: { tone: 'progress', label: 'progress', step: 3 },
  selected: { tone: 'advance', label: 'advance', step: 4 },
  not_selected: { tone: 'decline', label: 'decline', step: 4 },
  offered: { tone: 'action', label: 'action', step: 4 },
  hired: { tone: 'advance', label: 'advance', step: 5 },
  offer_declined: { tone: 'decline', label: 'closed', step: 4 },
  declined: { tone: 'decline', label: 'decline', step: 1 },
  lapsed: { tone: 'decline', label: 'closed', step: 1 },
  withdrawn: { tone: 'decline', label: 'closed', step: 1 },
};

export const STOPPED: readonly ApplicationStatus[] = [
  'not_selected',
  'offer_declined',
  'declined',
  'lapsed',
  'withdrawn',
];

/** Statuses where the candidate can open the viva booking page (book, then the one reschedule). */
export const VIVA_OPEN: readonly ApplicationStatus[] = ['viva_invited', 'viva_scheduled'];

/** Statuses where the candidate can open the online assessment. */
export const ASSESSMENT_OPEN: readonly ApplicationStatus[] = ['assessment_invited', 'assessment_in_progress'];
