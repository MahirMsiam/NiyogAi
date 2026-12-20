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

export type LetterParts = {
  locale: Locale;
  version: string;
  heading: string;
  note: string;
  greeting: string;
  body: string;
  rows: { label: string; value: string }[];
};

/** The one source of the letter's content: plain text, escaped by whoever renders it (React, or `renderLetter`). */
export function letterParts(i: LetterInput, locale: Locale): LetterParts {
  const t = TEXT[locale];
  return {
    locale,
    version: LETTER_VERSION,
    heading: t.title,
    note: t.note,
    greeting: `${t.dear} ${i.candidateName},`,
    body: t.body,
    rows: [
      { label: t.position, value: locale === 'bn' ? i.positionTitleBn : i.positionTitleEn },
      { label: t.salary, value: String(i.salary) },
      { label: t.joining, value: i.joiningDate },
      { label: t.location, value: i.location },
      { label: t.manager, value: `${i.reportingManagerName} (${i.reportingManagerEmail})` },
      { label: t.expires, value: dhakaDate(i.expiresAt) },
    ],
  };
}

export function renderLetter(i: LetterInput, locale: Locale): string {
  const p = letterParts(i, locale);
  return [
    `<article class="offer-letter" data-version="${p.version}" lang="${locale}">`,
    `<h1>${esc(p.heading)}</h1>`,
    `<p><em>${esc(p.note)}</em></p>`,
    `<p>${esc(p.greeting)}</p>`,
    `<p>${esc(p.body)}</p>`,
    '<table>',
    ...p.rows.map((r) => `<tr><th>${esc(r.label)}</th><td>${esc(r.value)}</td></tr>`),
    '</table>',
    '</article>',
  ].join('\n');
}

/** Covers both locales and every input field, so it does not depend on the reader's locale. */
export const letterSha256 = (i: LetterInput) =>
  createHash('sha256')
    .update(`${renderLetter(i, 'bn')}\n---\n${renderLetter(i, 'en')}`)
    .digest('hex');
