import { DomainError, err, ok, type Actor, type ActorType, type Result } from '@/shared/kernel';
import { APPLICATION_STATUSES, TERMINAL_STATUSES, type ApplicationStatus } from './status';

/** [from, event, to, allowed actors, requires a reason]. Mirrors the diagram in 03 §B.3. */
const TABLE = [
  ['submitted', 'start_screening', 'screening', ['system']],
  ['screening', 'text_missing', 'needs_text_cv', ['system']],
  ['needs_text_cv', 'cv_reuploaded', 'screening', ['candidate']],
  ['needs_text_cv', 'text_deadline_passed', 'screen_review', ['system']],
  ['screening', 'screen_to_review', 'screen_review', ['system']],
  ['screening', 'screen_advance', 'assessment_invited', ['system']],
  ['screening', 'screen_decline', 'declined', ['system']],
  ['screen_review', 'review_advance', 'assessment_invited', ['human'], true],
  ['screen_review', 'review_decline', 'declined', ['human'], true],
  ['assessment_invited', 'start_assessment', 'assessment_in_progress', ['candidate']],
  ['assessment_invited', 'lapse_assessment', 'lapsed', ['system']],
  ['assessment_in_progress', 'submit_assessment', 'assessment_scoring', ['candidate', 'system']],
  ['assessment_scoring', 'assessment_to_review', 'assessment_review', ['system']],
  ['assessment_scoring', 'assessment_advance', 'viva_invited', ['system']],
  ['assessment_scoring', 'assessment_decline', 'declined', ['system']],
  ['assessment_review', 'review_assessment_advance', 'viva_invited', ['human'], true],
  ['assessment_review', 'review_assessment_decline', 'declined', ['human'], true],
  ['viva_invited', 'book_viva', 'viva_scheduled', ['candidate']],
  ['viva_invited', 'lapse_viva_booking', 'lapsed', ['system']],
  ['viva_scheduled', 'complete_viva', 'viva_completed', ['human']],
  ['viva_scheduled', 'record_no_show', 'lapsed', ['human']],
  ['viva_completed', 'select_candidate', 'selected', ['human'], true],
  ['viva_completed', 'reject_candidate', 'not_selected', ['human'], true],
  ['selected', 'send_offer', 'offered', ['system']],
  ['offered', 'accept_offer', 'hired', ['candidate']],
  ['offered', 'decline_offer', 'offer_declined', ['candidate', 'system']],
  ['offered', 'withdraw_offer', 'selected', ['human'], true],
  // 'declined' and 'lapsed' do not record the stage: the caller must pick the matching event.
  ['declined', 'overturn_screening_decline', 'assessment_invited', ['human'], true],
  ['declined', 'overturn_assessment_decline', 'viva_invited', ['human'], true],
  ['lapsed', 'reschedule_viva', 'viva_invited', ['human'], true],
] as const;

export type TransitionEvent = (typeof TABLE)[number][1] | 'withdraw';

export type Transition = {
  from: ApplicationStatus;
  event: TransitionEvent;
  to: ApplicationStatus;
  actors: readonly ActorType[];
  requiresReason?: boolean;
};

export const TRANSITIONS: readonly Transition[] = [
  ...TABLE.map(([from, event, to, actors, requiresReason]) => ({
    from,
    event,
    to,
    actors,
    requiresReason: requiresReason === true,
  })),
  ...APPLICATION_STATUSES.filter((s) => !TERMINAL_STATUSES.includes(s)).map((from) => ({
    from,
    event: 'withdraw' as const,
    to: 'withdrawn' as const,
    actors: ['candidate'] as const,
  })),
];

export const findTransition = (from: ApplicationStatus, event: TransitionEvent) =>
  TRANSITIONS.find((t) => t.from === from && t.event === event);

export function decideTransition(
  current: ApplicationStatus,
  event: TransitionEvent,
  actor: Actor,
): Result<ApplicationStatus> {
  const t = findTransition(current, event);
  if (!t) return err(new DomainError('conflict', `Cannot ${event} from ${current}`));
  if (t.actors.includes(actor.type)) return ok(t.to);
  return t.actors.every((a) => a === 'human')
    ? err(new DomainError('human_decision_required', 'Only a person can make this decision'))
    : err(new DomainError('forbidden', 'This actor cannot make this change'));
}
