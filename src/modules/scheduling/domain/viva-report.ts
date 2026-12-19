import type { Locale } from '@/shared/kernel';
import { VIVA_CRITERIA, type VivaCriterion } from './rubric';

export type VivaBand = 'strong' | 'ok' | 'to_improve';
export type LapseStep = 'assessment' | 'viva_booking' | 'viva_attendance';
export type VivaReport =
  | {
      kind: 'not_selected';
      language: Locale;
      opening: string;
      criteria: { criterion: VivaCriterion; band: VivaBand; text: string }[];
      closing: string;
    }
  | { kind: 'lapsed'; language: Locale; step: LapseStep; notice: string };

/** The ONLY input to the report. No comment, name, member id, recommendation or count: F1 by construction. */
export type NotSelectedInput = { language: Locale; averages: Record<VivaCriterion, number> | null };

/** Compares the already-rounded average, so 3.95 (rounded to 4.0 by `averageRatings`) is strong. */
export const bandOf = (average: number): VivaBand =>
  average >= 4 ? 'strong' : average >= 3 ? 'ok' : 'to_improve';

// Fixed sentences. The Bangla wording is not reviewed by HR (like the viva rubric, ADR-010).
const COPY = {
  en: {
    opening:
      'Thank you for coming to your viva. The panel looked at four areas. This is how they saw each one.',
    closing:
      'We could not offer you the position this time. We hope this helps you prepare, and we would be glad to see you apply again.',
    area: {
      knowledge: 'knowledge',
      communication: 'communication',
      problem_solving: 'problem solving',
      role_fit: 'fit with the role',
    },
    strong: (a: string) => `You showed strong ${a}.`,
    ok: (a: string) => `Your ${a} was fair, with room to grow.`,
    to_improve: (a: string) => `${a.charAt(0).toUpperCase()}${a.slice(1)} is the area to work on most.`,
    lapsed: {
      assessment:
        'You did not start your online assessment before the window closed, so your application has ended.',
      viva_booking:
        'You did not book a viva time before the booking window closed, so your application has ended.',
      viva_attendance: 'You did not attend your booked viva, so your application has ended.',
    },
  },
  bn: {
    opening: 'ভাইভায় আসার জন্য ধন্যবাদ। প্যানেল চারটি বিষয় দেখেছে। প্রতিটি বিষয়ে তাদের মূল্যায়ন নিচে দেওয়া হলো।',
    closing:
      'এবার আমরা আপনাকে পদটিতে নিয়োগ দিতে পারছি না। আশা করি এটি আপনার প্রস্তুতিতে সহায়ক হবে, এবং আপনি আবার আবেদন করলে আমরা খুশি হব।',
    area: {
      knowledge: 'জ্ঞান',
      communication: 'যোগাযোগ',
      problem_solving: 'সমস্যা সমাধান',
      role_fit: 'পদের সঙ্গে মানানসই হওয়া',
    },
    strong: (a: string) => `আপনার ${a} খুব ভালো ছিল।`,
    ok: (a: string) => `আপনার ${a} মোটামুটি ছিল, আরও উন্নতির সুযোগ আছে।`,
    to_improve: (a: string) => `${a} সবচেয়ে বেশি উন্নতির প্রয়োজন।`,
    lapsed: {
      assessment: 'সময়সীমা শেষ হওয়ার আগে আপনি অনলাইন মূল্যায়ন শুরু করেননি, তাই আপনার আবেদন শেষ হয়েছে।',
      viva_booking: 'বুকিংয়ের সময়সীমা শেষ হওয়ার আগে আপনি ভাইভার সময় বুক করেননি, তাই আপনার আবেদন শেষ হয়েছে।',
      viva_attendance: 'আপনি বুক করা ভাইভায় উপস্থিত হননি, তাই আপনার আবেদন শেষ হয়েছে।',
    },
  },
} as const;

export function buildNotSelected(i: NotSelectedInput): VivaReport {
  const c = COPY[i.language];
  // Read only `language` and `averages`: anything else on the object never reaches the report.
  const averages = i.averages;
  return {
    kind: 'not_selected',
    language: i.language,
    opening: c.opening,
    criteria: averages
      ? VIVA_CRITERIA.map((criterion) => {
          const band = bandOf(averages[criterion]);
          return { criterion, band, text: c[band](c.area[criterion]) };
        })
      : [],
    closing: c.closing,
  };
}

export const buildLapsed = (i: { language: Locale; step: LapseStep }): VivaReport => ({
  kind: 'lapsed',
  language: i.language,
  step: i.step,
  notice: COPY[i.language].lapsed[i.step],
});

const STEPS: Record<string, LapseStep> = {
  lapse_assessment: 'assessment',
  lapse_viva_booking: 'viva_booking',
  record_no_show: 'viva_attendance',
};
export const lapseStepOf = (event: string): LapseStep | null => STEPS[event] ?? null;
