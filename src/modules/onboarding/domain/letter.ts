import { createHash } from 'node:crypto';
import type { Locale } from '@/shared/kernel';

/** Immutable once an offer has used it: a wording change is a new `offer-letter-v2`, never an edit. */
export const LETTER_VERSION = 'offer-letter-v1';

export type LetterInput = {
  candidateName: string;
  positionTitleBn: string;
  positionTitleEn: string;
  salary: number;
  joiningDate: string;
  location: string;
  reportingManagerName: string;
  reportingManagerEmail: string;
  expiresAt: Date;
};

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// No Intl: a Node or ICU upgrade must never change the hash. Asia/Dhaka is UTC+6 with no DST.
const dhakaDate = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

const TEXT = {
  bn: {
    title: 'নিয়োগপত্র',
    note: 'কাল্পনিক ভাষা, মানবসম্পদ বিভাগ কর্তৃক পর্যালোচিত নয় (synthetic wording, not HR-reviewed)',
    dear: 'প্রিয়',
    body: 'আপনাকে নিম্নলিখিত শর্তে নিয়োগের প্রস্তাব দেওয়া হচ্ছে।',
    position: 'পদ',
    salary: 'বেতন (BDT per month)',
    joining: 'যোগদানের তারিখ',
    location: 'কর্মস্থল',
    manager: 'রিপোর্টিং ম্যানেজার',
    expires: 'প্রস্তাবের মেয়াদ শেষ',
  },
  en: {
    title: 'Offer of employment',
    note: 'Synthetic wording, not HR-reviewed',
    dear: 'Dear',
    body: 'We are pleased to offer you employment on the following terms.',
    position: 'Position',
    salary: 'Salary (BDT per month)',
    joining: 'Joining date',
    location: 'Location',
    manager: 'Reporting manager',
    expires: 'This offer expires on',
  },
} as const;

export function renderLetter(i: LetterInput, locale: Locale): string {
  const t = TEXT[locale];
  const row = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`;
  return [
    `<article class="offer-letter" data-version="${LETTER_VERSION}" lang="${locale}">`,
    '<style>.offer-letter{max-width:42rem;margin:auto}.offer-letter th{text-align:left;padding-right:1rem}@media print{.offer-letter{max-width:none}}</style>',
    `<h1>${esc(t.title)}</h1>`,
    `<p><em>${esc(t.note)}</em></p>`,
    `<p>${esc(t.dear)} ${esc(i.candidateName)},</p>`,
    `<p>${esc(t.body)}</p>`,
    '<table>',
    row(t.position, locale === 'bn' ? i.positionTitleBn : i.positionTitleEn),
    row(t.salary, String(i.salary)),
    row(t.joining, i.joiningDate),
    row(t.location, i.location),
    row(t.manager, `${i.reportingManagerName} (${i.reportingManagerEmail})`),
    row(t.expires, dhakaDate(i.expiresAt)),
    '</table>',
    '</article>',
  ].join('\n');
}

/** Covers both locales and every input field, so it does not depend on the reader's locale. */
export const letterSha256 = (i: LetterInput) =>
  createHash('sha256')
    .update(`${renderLetter(i, 'bn')}\n---\n${renderLetter(i, 'en')}`)
    .digest('hex');
