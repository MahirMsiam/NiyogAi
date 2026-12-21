import type { Db } from '@/shared/db/client';
import { PRACTICE_RUBRIC, type PracticeFamily } from '@/modules/assistant';
import { practiceQuestions } from '@/modules/assistant/infrastructure/schema';

/** Synthetic practice questions, not reviewed by HR (design D9). None repeats a live voice-bank question. */
export const PRACTICE_BANK: Record<PracticeFamily, { en: string; bn: string }[]> = {
  'medical-information-officer': [
    {
      en: 'Describe how you would prepare before meeting a doctor who has little time.',
      bn: 'ব্যস্ত একজন চিকিৎসকের সঙ্গে দেখা করার আগে আপনি কীভাবে প্রস্তুতি নেবেন, তা বলুন।',
    },
    {
      en: 'A doctor asks about a side effect you do not know. What do you do?',
      bn: 'একজন চিকিৎসক এমন একটি পার্শ্বপ্রতিক্রিয়ার কথা জানতে চাইলেন যা আপনি জানেন না। আপনি কী করবেন?',
    },
    {
      en: 'How do you keep accurate notes of your visits during a busy week?',
      bn: 'ব্যস্ত সপ্তাহে আপনার সফরের তথ্য কীভাবে নির্ভুলভাবে লিখে রাখবেন?',
    },
    {
      en: 'Tell us about a time you explained something technical to someone without the background.',
      bn: 'এমন একটি ঘটনা বলুন যখন আপনি কারিগরি কিছু ব্যাখ্যা করেছেন এমন কাউকে যার সেই পটভূমি ছিল না।',
    },
  ],
  'field-counsellor': [
    {
      en: 'How would you help a worried visitor feel comfortable enough to talk openly?',
      bn: 'উদ্বিগ্ন একজন সেবাগ্রহীতা যেন খোলামনে কথা বলতে পারেন, সেজন্য আপনি কী করবেন?',
    },
    {
      en: 'What would you do if a client disagrees with your advice?',
      bn: 'কোনো সেবাগ্রহীতা আপনার পরামর্শের সঙ্গে একমত না হলে আপনি কী করবেন?',
    },
    {
      en: 'Describe how you plan a day of home visits across several villages.',
      bn: 'কয়েকটি গ্রামে একদিনের বাড়ি পরিদর্শনের পরিকল্পনা আপনি কীভাবে করবেন, তা বর্ণনা করুন।',
    },
    {
      en: 'Give an example of when you stayed calm while someone was upset with you.',
      bn: 'কেউ আপনার ওপর বিরক্ত থাকা অবস্থায় আপনি শান্ত ছিলেন, এমন একটি উদাহরণ দিন।',
    },
  ],
  'production-officer': [
    {
      en: 'How do you check that a shift follows the cleanliness rules every day?',
      bn: 'প্রতিদিন একটি শিফট পরিচ্ছন্নতার নিয়ম মানছে কি না, আপনি কীভাবে যাচাই করেন?',
    },
    {
      en: 'A machine stops in the middle of a batch. What are your first steps?',
      bn: 'একটি ব্যাচের মাঝপথে মেশিন বন্ধ হয়ে গেল। আপনার প্রথম পদক্ষেপগুলো কী হবে?',
    },
    {
      en: 'How would you explain a new safety step to a team that is used to the old way?',
      bn: 'পুরনো পদ্ধতিতে অভ্যস্ত একটি দলকে নতুন নিরাপত্তা ধাপ আপনি কীভাবে বোঝাবেন?',
    },
    {
      en: 'Describe a time you found a mistake in your own work and what you did next.',
      bn: 'নিজের কাজে ভুল খুঁজে পেয়েছিলেন এমন একটি ঘটনা এবং এরপর আপনি কী করেছিলেন, তা বলুন।',
    },
  ],
};

/** Replaces the bank, so a re-run does not duplicate it. Existing sessions keep their question ids. */
export async function seedPracticeBank(db: Db): Promise<void> {
  const rows = (Object.entries(PRACTICE_BANK) as [PracticeFamily, { en: string; bn: string }[]][]).flatMap(
    ([family, qs]) =>
      qs.flatMap((q) =>
        (['en', 'bn'] as const).map((lang) => ({ family, lang, text: q[lang], rubric: PRACTICE_RUBRIC })),
      ),
  );
  await db.transaction(async (tx) => {
    await tx.delete(practiceQuestions);
    await tx.insert(practiceQuestions).values(rows);
  });
}
