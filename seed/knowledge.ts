import { sql } from 'drizzle-orm';
import { createAssistantCore } from '@/modules/assistant';
import type { SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import type { Clock } from '@/shared/kernel';
import { KNOWLEDGE_MARKERS } from './knowledge-markers';

type Text = { title: string; body: string };
// Synthetic Shapla Pharma text, not HR-reviewed. Each document ends with its marker phrase.
const TEXT: Record<string, { en: Text; bn: Text }> = {
  about: {
    en: {
      title: 'About Shapla Pharma',
      body: 'Shapla Pharma is a fictional pharmaceutical company with offices in Dhaka and field teams in every division.\n\nWe make and sell medicines for common illnesses and employ medical information officers, field counsellors and production officers.',
    },
    bn: {
      title: 'শাপলা ফার্মা সম্পর্কে',
      body: 'শাপলা ফার্মা একটি কাল্পনিক ওষুধ কোম্পানি। ঢাকায় আমাদের অফিস এবং প্রতিটি বিভাগে মাঠপর্যায়ের দল আছে।\n\nআমরা সাধারণ রোগের ওষুধ তৈরি ও বিক্রি করি এবং মেডিক্যাল ইনফরমেশন অফিসার, ফিল্ড কাউন্সেলর ও প্রোডাকশন অফিসার নিয়োগ দিই।',
    },
  },
  apply: {
    en: {
      title: 'How to apply',
      body: 'Choose an open job on the careers page, fill in the short form and upload your CV as a PDF. You will receive a confirmation by email.\n\nYou can apply once for each job. Check your status in the candidate portal after signing in with an email code.',
    },
    bn: {
      title: 'কীভাবে আবেদন করবেন',
      body: 'ক্যারিয়ার পাতা থেকে একটি খোলা পদ বেছে নিন, ছোট ফর্মটি পূরণ করুন এবং পিডিএফ আকারে সিভি আপলোড করুন। ইমেইলে নিশ্চিতকরণ পাবেন।\n\nপ্রতিটি পদে একবারই আবেদন করা যায়। ইমেইল কোড দিয়ে সাইন ইন করে পোর্টালে আপনার অবস্থা দেখুন।',
    },
  },
  stages: {
    en: {
      title: 'The selection stages',
      body: 'After the CV check there is a written assessment, a short voice interview and a viva with a panel. A person makes every decision.\n\nEach stage tells you the next step and how long you have. Ask for a written alternative if you need one.',
    },
    bn: {
      title: 'নির্বাচনের ধাপগুলো',
      body: 'সিভি যাচাইয়ের পর লিখিত মূল্যায়ন, সংক্ষিপ্ত ভয়েস ইন্টারভিউ এবং প্যানেলের সামনে ভাইভা হয়। প্রতিটি সিদ্ধান্ত একজন মানুষ নেন।\n\nপ্রতিটি ধাপে পরবর্তী করণীয় ও সময় জানানো হয়। প্রয়োজনে লিখিত বিকল্প চাইতে পারেন।',
    },
  },
  viva: {
    en: {
      title: 'Preparing for the viva',
      body: 'Arrive ten minutes early with a photo ID. The panel asks about your experience and how you would handle a real situation.\n\nThere are no trick questions. Each panel member scores you separately before they compare notes.',
    },
    bn: {
      title: 'ভাইভার প্রস্তুতি',
      body: 'ছবিসহ পরিচয়পত্র নিয়ে দশ মিনিট আগে পৌঁছান। প্যানেল আপনার অভিজ্ঞতা এবং বাস্তব পরিস্থিতি সামলানোর উপায় জানতে চাইবে।\n\nকোনো ধাঁধা প্রশ্ন নেই। আলোচনার আগে প্রত্যেক সদস্য আলাদাভাবে নম্বর দেন।',
    },
  },
  joining: {
    en: {
      title: 'Joining checklist for new employees',
      body: 'Before day one, upload your National ID and your certificates in the onboarding page. HR will tell you if something needs a new copy.\n\nOn day seven, thirty, sixty and ninety you will be asked four short check-in questions.',
    },
    bn: {
      title: 'নতুন কর্মীর যোগদান তালিকা',
      body: 'প্রথম দিনের আগে অনবোর্ডিং পাতায় জাতীয় পরিচয়পত্র ও সনদ আপলোড করুন। নতুন কপি লাগলে এইচআর জানাবে।\n\nসপ্তম, ত্রিশতম, ষাটতম ও নব্বইতম দিনে চারটি ছোট চেক-ইন প্রশ্ন করা হবে।',
    },
  },
  leave: {
    en: {
      title: 'Leave policy',
      body: 'Employees receive annual, sick and casual leave. Request leave from your reporting manager at least three working days ahead, except for sickness.\n\nUnused casual leave does not carry over to the next year.',
    },
    bn: {
      title: 'ছুটির নীতি',
      body: 'কর্মীরা বার্ষিক, অসুস্থতাজনিত ও নৈমিত্তিক ছুটি পান। অসুস্থতা ছাড়া অন্তত তিন কর্মদিবস আগে রিপোর্টিং ম্যানেজারের কাছে ছুটি চান।\n\nব্যবহার না হওয়া নৈমিত্তিক ছুটি পরের বছরে যায় না।',
    },
  },
  field: {
    en: {
      title: 'Field visit rules',
      body: 'Field staff log each visit with the clinic name and time on the same day. Samples are signed out and back in at the regional store.\n\nReport any safety problem to your manager before leaving the site.',
    },
    bn: {
      title: 'মাঠ পরিদর্শনের নিয়ম',
      body: 'মাঠকর্মীরা একই দিনে ক্লিনিকের নাম ও সময়সহ প্রতিটি পরিদর্শন লিপিবদ্ধ করেন। নমুনা আঞ্চলিক স্টোর থেকে নেওয়া ও ফেরত দেওয়ার সময় স্বাক্ষর করতে হয়।\n\nস্থান ছাড়ার আগে যেকোনো নিরাপত্তা সমস্যা ম্যানেজারকে জানান।',
    },
  },
  expenses: {
    en: {
      title: 'Expense claims',
      body: 'Claim travel and meal costs within fourteen days with the receipt attached. Your manager approves, then finance pays with the next salary.\n\nClaims without a receipt are returned.',
    },
    bn: {
      title: 'খরচের দাবি',
      body: 'রসিদ সংযুক্ত করে চৌদ্দ দিনের মধ্যে যাতায়াত ও খাবারের খরচ দাবি করুন। ম্যানেজার অনুমোদন দিলে অর্থ বিভাগ পরবর্তী বেতনের সঙ্গে পরিশোধ করে।\n\nরসিদ ছাড়া দাবি ফেরত দেওয়া হয়।',
    },
  },
  grades: {
    en: {
      title: 'Pay grade review (managers only)',
      body: 'Managers review pay grades once a year with HR. Changes above one grade need director approval.\n\nDo not share grade bands outside the management group.',
    },
    bn: {
      title: 'বেতন গ্রেড পর্যালোচনা (শুধু ম্যানেজার)',
      body: 'ম্যানেজাররা বছরে একবার এইচআরের সঙ্গে বেতন গ্রেড পর্যালোচনা করেন। এক গ্রেডের বেশি পরিবর্তনে পরিচালকের অনুমোদন লাগে।\n\nব্যবস্থাপনা দলের বাইরে গ্রেডের সীমা জানাবেন না।',
    },
  },
  succession: {
    en: {
      title: 'Succession plan (directors only)',
      body: 'The succession plan names who would act for each director role for up to ninety days. It is reviewed every January.\n\nThis document is for directors only and must not be forwarded.',
    },
    bn: {
      title: 'উত্তরাধিকার পরিকল্পনা (শুধু পরিচালক)',
      body: 'উত্তরাধিকার পরিকল্পনায় প্রতিটি পরিচালক পদে নব্বই দিন পর্যন্ত কে দায়িত্ব পালন করবেন তা লেখা আছে। প্রতি জানুয়ারিতে এটি পর্যালোচনা করা হয়।\n\nএই নথি শুধু পরিচালকদের জন্য; এটি ফরওয়ার্ড করা যাবে না।',
    },
  },
};

/** Removes every knowledge document (chunks go with them) so a reseed starts clean. */
export const wipeKnowledge = (db: Db) => db.execute(sql`DELETE FROM assistant.knowledge_documents`);

/** Creates and publishes the 20 synthetic documents through the real service, as the seeded hr_admin. */
export async function seedKnowledge(deps: { db: Db; clock: Clock; audit: AuditWriter; adminId: string }) {
  const admin = {
    id: deps.adminId,
    sessionId: 'seed',
    email: 'hr.admin@shapla.test',
    role: 'hr_admin',
    accessLevel: 5,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
  } satisfies SessionUser;
  const { knowledge } = createAssistantCore({ ...deps, minScore: 0.3 });
  for (const m of KNOWLEDGE_MARKERS) {
    const text = TEXT[m.key]![m.lang];
    const made = await knowledge.create(admin, {
      title: text.title,
      lang: m.lang,
      body: `${text.body}\n\n${m.marker}`,
      level: m.level,
    });
    if (!made.ok) throw made.error;
    const done = await knowledge.publish(admin, made.value.id);
    if (!done.ok) throw done.error;
  }
}
