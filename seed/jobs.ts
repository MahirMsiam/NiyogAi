import type { Db } from '@/shared/db/client';
import { createJobs, TEMPLATE_DEFAULTS, type Criterion, type JobConfig } from '@/modules/jobs';
import { questions } from '@/modules/jobs/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { fixedClock } from '@/shared/kernel';
import { COMPANY, POSITIONS } from './company';
// Synthetic question banks, not reviewed by HR (Plan 2, D5).
import counsellorBank from './questions/field-counsellor.json';
import officerBank from './questions/medical-information-officer.json';
import productionBank from './questions/production-officer.json';

const DAY = 86_400_000;

const crit = (id: string, labelEn: string, labelBn: string, weight: number): Criterion => ({
  id,
  labelEn,
  labelBn,
  weight,
  descriptors: {
    0: `No sign of ${labelEn.toLowerCase()} in the CV`,
    2: `Some evidence of ${labelEn.toLowerCase()}`,
    4: `Clear, repeated evidence of ${labelEn.toLowerCase()}`,
  },
});

const base = { ...TEMPLATE_DEFAULTS, stageWeights: { ...TEMPLATE_DEFAULTS.stageWeights } };

export type SeededJob = {
  slug: string;
  id: string;
  configVersionId: string;
  config: JobConfig;
  closesAt: Date;
  titleEn: string;
  /** Subjects an eligible candidate may have; used to build candidates that pass or fail the rules. */
  subjects: string[];
};

const SPECS: {
  slug: string;
  subjects: string[];
  eligibility: JobConfig['eligibility'];
  criteria: Criterion[];
  bank: typeof officerBank;
}[] = [
  {
    slug: 'shapla-medical-information-officer',
    bank: officerBank,
    subjects: ['Pharmacy', 'Microbiology', 'Biochemistry'],
    eligibility: {
      minEducationLevel: 'bachelor',
      allowedSubjects: ['Pharmacy', 'Microbiology', 'Biochemistry'],
      minExperienceYears: 0,
    },
    criteria: [
      crit('pharma_knowledge', 'Pharmaceutical knowledge', 'ফার্মাসিউটিক্যাল জ্ঞান', 30),
      crit('communication', 'Communication with doctors', 'চিকিৎসকদের সাথে যোগাযোগ', 25),
      crit('reporting', 'Reporting and records', 'রিপোর্টিং ও রেকর্ড', 20),
      crit('target_delivery', 'Delivering targets', 'লক্ষ্যমাত্রা অর্জন', 25),
    ],
  },
  {
    slug: 'shapla-field-counsellor',
    bank: counsellorBank,
    subjects: ['Sociology', 'Psychology', 'Public Health', 'Pharmacy'],
    eligibility: { minEducationLevel: 'hsc', allowedSubjects: [], minExperienceYears: 1 },
    criteria: [
      crit('counselling', 'Counselling and listening', 'কাউন্সেলিং ও শোনা', 35),
      crit('field_work', 'Field work experience', 'মাঠপর্যায়ের অভিজ্ঞতা', 30),
      crit('local_language', 'Local language and outreach', 'স্থানীয় ভাষা ও আউটরিচ', 20),
      crit('documentation', 'Documentation', 'নথিভুক্তকরণ', 15),
    ],
  },
  {
    slug: 'shapla-production-officer',
    bank: productionBank,
    subjects: ['Pharmacy', 'Chemistry', 'Industrial Chemistry'],
    eligibility: {
      minEducationLevel: 'bachelor',
      allowedSubjects: ['Pharmacy', 'Chemistry', 'Industrial Chemistry'],
      minExperienceYears: 1,
    },
    criteria: [
      crit('gmp', 'GMP and quality practice', 'জিএমপি ও মান', 25),
      crit('process', 'Production process knowledge', 'উৎপাদন প্রক্রিয়ার জ্ঞান', 25),
      crit('safety', 'Safety compliance', 'নিরাপত্তা বিধি', 20),
      crit('team', 'Leading a shift team', 'শিফট দল পরিচালনা', 15),
      crit('records', 'Batch records', 'ব্যাচ রেকর্ড', 15),
    ],
  },
];

const bankRows = (jobPostingId: string, bank: typeof officerBank) => [
  ...bank.mcq.map((q) => ({ ...q, jobPostingId, kind: 'mcq' as const })),
  ...(['scenario', 'voice'] as const).flatMap((kind) =>
    bank[kind].map((q, i) => ({ ...q, jobPostingId, kind, position: i + 1 })),
  ),
];

/** Three published jobs with full configs and question banks, closing 30 days after `now`, via the real job commands. */
export async function seedJobs(db: Db, admin: { id: string }, now: Date): Promise<SeededJob[]> {
  const clock = fixedClock(now.toISOString());
  const jobs = createJobs({
    db,
    clock,
    audit: createAuditWriter(clock),
    // Seeding sends no events: the candidates' results are written directly.
    publisher: { publish: async () => {} },
  });
  const actor = { id: admin.id, role: 'hr_admin' as const };
  const out: SeededJob[] = [];
  for (const [i, spec] of SPECS.entries()) {
    const p = POSITIONS[i]!;
    const must = <T>(r: { ok: true; value: T } | { ok: false; error: Error }): T => {
      if (!r.ok) throw r.error;
      return r.value;
    };
    const position = must(await jobs.createPosition(actor, p));
    const closesAt = new Date(now.getTime() + 30 * DAY);
    const job = must(
      await jobs.createJob(actor, {
        positionId: position.id,
        slug: spec.slug,
        titleBn: p.titleBn,
        titleEn: p.titleEn,
        descriptionBn: `${COMPANY.name} (কাল্পনিক প্রতিষ্ঠান) এ ${p.titleBn} পদে নিয়োগ।`,
        descriptionEn: `${p.titleEn} at ${COMPANY.name}, a fictional company. All data in this demo is synthetic.`,
        location: 'Dhaka',
        vacancies: 3,
        opensAt: new Date(now.getTime() - 21 * DAY),
        closesAt,
      }),
    );
    const config: JobConfig = {
      ...base,
      eligibility: spec.eligibility,
      screeningRubric: { criteria: [...spec.criteria] },
    };
    const version = must(await jobs.setJobConfig(actor, job.id, config));
    // No command writes the bank yet (PRD JOB-04 is P1), so the seed inserts it directly.
    await db.insert(questions).values(bankRows(job.id, spec.bank));
    must(await jobs.publishJob(actor, job.id));
    out.push({
      slug: spec.slug,
      id: job.id,
      configVersionId: version.id,
      config,
      closesAt,
      titleEn: p.titleEn,
      subjects: [...spec.subjects],
    });
  }
  return out;
}
