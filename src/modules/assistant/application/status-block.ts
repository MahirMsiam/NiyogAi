import type { ApplicationStatus, MyApplication } from '@/modules/pipeline';
import type { Locale } from '@/shared/kernel';
import bn from '../../../../messages/bn.json';
import en from '../../../../messages/en.json';
import { MAX_STATUS_LINES } from '../domain/chat-input';
import { dhakaDay } from './caps';

const MESSAGES = { bn, en };

/** The candidate-facing wording of each status (the keys under `status` in messages/*.json), as in the portal. */
const LABEL: Record<ApplicationStatus, keyof typeof en.status> = {
  submitted: 'progress',
  screening: 'progress',
  needs_text_cv: 'action',
  screen_review: 'review',
  assessment_invited: 'advance',
  assessment_in_progress: 'progress',
  assessment_scoring: 'progress',
  assessment_review: 'review',
  viva_invited: 'advance',
  viva_scheduled: 'progress',
  viva_completed: 'progress',
  selected: 'advance',
  not_selected: 'decline',
  offered: 'action',
  hired: 'advance',
  offer_declined: 'closed',
  declined: 'decline',
  lapsed: 'closed',
  withdrawn: 'closed',
};

const title = (a: MyApplication, l: Locale) => (l === 'bn' ? a.jobTitleBn : a.jobTitleEn);

/**
 * The status block, built by code from the signed-in user's own applications and nothing else (A5): title by
 * locale, the portal's status label, the next step, the date of the last change. There is no deadline in the data.
 */
export function statusLines(apps: MyApplication[], locale: Locale): string[] {
  const m = MESSAGES[locale];
  const next = m.me.next as Record<string, string>;
  return apps
    .slice(0, MAX_STATUS_LINES)
    .map((a) =>
      [
        title(a, locale),
        m.status[LABEL[a.status]],
        next[a.nextStep],
        m.me.updated.replace('{date}', dhakaDay(a.statusChangedAt)),
      ]
        .filter(Boolean)
        .join(' | '),
    );
}

/** What the sources list shows for the `status` citation: the user's own application titles. */
export function statusSourceTitle(apps: MyApplication[], locale: Locale): string {
  const titles = apps.slice(0, MAX_STATUS_LINES).map((a) => title(a, locale));
  return `${MESSAGES[locale].assistant.statusSource}: ${titles.join(', ')}`;
}
