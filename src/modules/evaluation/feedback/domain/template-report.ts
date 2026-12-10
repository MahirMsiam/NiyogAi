import type { Locale } from '@/shared/kernel';

export type FeedbackReport = {
  summary: string;
  strengths: string[];
  improvements: { area: string; action: string }[];
  practiceSuggestions: string[];
  language: Locale;
  source: 'ai' | 'template';
};

export type CriterionResult = { label: string; ratingBand: 'strong' | 'ok' | 'weak' };

type Copy = {
  summary: string;
  strengths: [string, string];
  /** Actions for the candidate's own weak areas, one per position. */
  actions: [string, string, string];
  /** Used when fewer than 3 areas need work. 5, because up to 2 may already be strengths. */
  general: [Improvement, Improvement, Improvement, Improvement, Improvement];
  study: (topic: string) => string;
  practice: string;
};
type Improvement = FeedbackReport['improvements'][number];

const COPY: Record<Locale, Copy> = {
  en: {
    summary:
      'Thank you for the time and effort you put into your application. We will not be taking it further this time. The points below can help you prepare for your next one.',
    strengths: ['You took the time to apply.', 'You are open to feedback and to improving.'],
    actions: [
      'Choose one real example from your work or study that shows this. Write down the situation, what you did and the result.',
      'Read about this topic, then explain it in your own words to a friend in two minutes.',
      'Write a short answer to a practice question on this. Check that it gives a reason and an example.',
    ],
    general: [
      {
        area: 'Concrete examples',
        action: 'Prepare three short stories from your own experience, each with a clear result.',
      },
      {
        area: 'Knowledge of the role',
        action: 'Read the job description again and note what you would do for each duty.',
      },
      {
        area: 'Clear answers',
        action: 'Answer the question first, then give your reason. Read it once before you submit.',
      },
      {
        area: 'Time management',
        action: 'Set a timer while you practise and leave a few minutes to check your answers.',
      },
      {
        area: 'Understanding the question',
        action: 'Read each question twice and note every part it asks for before you answer.',
      },
    ],
    study: (topic) => `Study this topic: ${topic}`,
    practice: 'Practise answering common interview questions aloud, in two minutes each.',
  },
  bn: {
    summary:
      'আবেদনে সময় ও শ্রম দেওয়ার জন্য আপনাকে ধন্যবাদ। এবার আমরা আপনার আবেদনটি পরের ধাপে নিতে পারছি না। নিচের পরামর্শগুলো পরেরবারের প্রস্তুতিতে আপনার কাজে লাগবে।',
    strengths: ['আপনি সময় নিয়ে আবেদন করেছেন।', 'আপনি মতামত জানতে ও নিজেকে আরও ভালো করতে আগ্রহী।'],
    actions: [
      'আপনার কাজ বা পড়াশোনা থেকে এ বিষয়ের একটি বাস্তব উদাহরণ বেছে নিন। পরিস্থিতি, আপনার পদক্ষেপ ও ফলাফল লিখে ফেলুন।',
      'বিষয়টি নিয়ে পড়ুন, তারপর দুই মিনিটে নিজের ভাষায় একজন বন্ধুকে বুঝিয়ে বলুন।',
      'এ বিষয়ের একটি অনুশীলন প্রশ্নের ছোট উত্তর লিখুন। উত্তরে কারণ ও উদাহরণ আছে কি না দেখে নিন।',
    ],
    general: [
      {
        area: 'বাস্তব উদাহরণ',
        action: 'নিজের অভিজ্ঞতা থেকে তিনটি ছোট ঘটনা তৈরি রাখুন, প্রতিটিতে স্পষ্ট ফলাফল থাকবে।',
      },
      {
        area: 'পদটি সম্পর্কে ধারণা',
        action: 'চাকরির বিবরণটি আবার পড়ুন এবং প্রতিটি দায়িত্বে আপনি কী করবেন তা লিখে রাখুন।',
      },
      {
        area: 'গোছানো উত্তর',
        action: 'আগে প্রশ্নের সরাসরি উত্তর দিন, তারপর কারণ বলুন। জমা দেওয়ার আগে একবার পড়ে নিন।',
      },
      {
        area: 'সময় ব্যবস্থাপনা',
        action: 'ঘড়ি ধরে অনুশীলন করুন এবং উত্তর যাচাই করার জন্য কয়েক মিনিট হাতে রাখুন।',
      },
      {
        area: 'প্রশ্ন বোঝা',
        action: 'উত্তর দেওয়ার আগে প্রশ্নটি দুবার পড়ুন এবং কী কী জানতে চাওয়া হয়েছে তা টুকে নিন।',
      },
    ],
    study: (topic) => `এ বিষয়টি পড়ুন: ${topic}`,
    practice: 'সাক্ষাৎকারের সাধারণ প্রশ্নগুলোর উত্তর মুখে বলে অনুশীলন করুন, প্রতিটি দুই মিনিটে।',
  },
};

/**
 * The fallback when the model's report cannot be used. Built only from rubric labels and fixed
 * text, never from the model's reasons, which may quote answers or questions.
 */
export function templateReport(input: {
  language: Locale;
  criteria: CriterionResult[];
  practiceTopics: string[];
}): FeedbackReport {
  const { language, criteria, practiceTopics } = input;
  const copy = COPY[language];
  const labels = (band: CriterionResult['ratingBand']) =>
    criteria.filter((c) => c.ratingBand === band).map((c) => c.label);
  const unique = (list: string[]) => [...new Set(list)];

  const strengths = unique([...labels('strong'), ...labels('ok')]).slice(0, 2);
  const toImprove = unique([...labels('weak'), ...labels('ok')]).filter((l) => !strengths.includes(l));
  const own = copy.actions.flatMap((action, i) => {
    const area = toImprove[i];
    return area ? [{ area, action }] : [];
  });

  const used = new Set([...strengths, ...own.map((i) => i.area)]);
  const general = copy.general.filter((i) => !used.has(i.area));

  return {
    summary: copy.summary,
    strengths: [...strengths, ...copy.strengths].slice(0, 2),
    improvements: [...own, ...general].slice(0, 3),
    practiceSuggestions: [...practiceTopics.map(copy.study), copy.practice],
    language,
    source: 'template',
  };
}
