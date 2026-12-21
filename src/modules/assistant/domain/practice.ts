/** The three role families, named after the seeded job slugs' question banks. */
export const PRACTICE_FAMILIES = [
  'medical-information-officer',
  'field-counsellor',
  'production-officer',
] as const;
export type PracticeFamily = (typeof PRACTICE_FAMILIES)[number];

export const PRACTICE_QUESTIONS_PER_SESSION = 3;
/** A shorter transcript is treated as silence, as in the live voice stage. */
export const PRACTICE_MIN_WORDS = 3;

/** Content-only criteria (04 §A3): never accent, grammar or fluency. */
export const PRACTICE_RUBRIC = {
  criteria: [
    { id: 'relevance', labelEn: 'Answers the question asked', labelBn: 'প্রশ্নের উত্তর দেওয়া' },
    {
      id: 'reasoning',
      labelEn: 'Gives a reason or a step-by-step approach',
      labelBn: 'কারণ বা ধাপে ধাপে পদ্ধতি',
    },
    { id: 'example', labelEn: 'Gives a concrete example', labelBn: 'একটি বাস্তব উদাহরণ' },
  ],
} as const;

export const countWords = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;
