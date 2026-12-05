export const APPLICATION_STATUSES = [
  'submitted',
  'screening',
  'needs_text_cv',
  'screen_review',
  'assessment_invited',
  'assessment_in_progress',
  'assessment_scoring',
  'assessment_review',
  'viva_invited',
  'viva_scheduled',
  'viva_completed',
  'selected',
  'not_selected',
  'offered',
  'hired',
  'offer_declined',
  'declined',
  'lapsed',
  'withdrawn',
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** The process has ended for the candidate, so there is nothing left to withdraw from. */
export const TERMINAL_STATUSES: readonly ApplicationStatus[] = [
  'not_selected',
  'hired',
  'offer_declined',
  'declined',
  'lapsed',
  'withdrawn',
];
