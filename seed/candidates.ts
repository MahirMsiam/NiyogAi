import { DISTRICTS } from '@/modules/pipeline';
import { checkEligibility, type Eligibility } from '@/modules/evaluation/screening/domain/eligibility';
import { bandFor } from '@/modules/evaluation/screening/domain/band';
import { computeFitScore } from '@/modules/evaluation/screening/domain/score';
import type { Band } from '@/shared/kernel';
import bnFamily from './names/bn-family.json';
import bnGiven from './names/bn-given.json';
import enGiven from './names/en-given.json';
import type { SeededJob } from './jobs';

/** Small deterministic PRNG (mulberry32): the same seed always gives the same candidates. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
  };
}
export type Rng = ReturnType<typeof rng>;

const PUBLIC = [
  'University of Dhaka',
  'University of Rajshahi',
  'Jahangirnagar University',
  'Khulna University',
  'University of Chittagong',
  'Shahjalal University of Science and Technology',
];
const PRIVATE = [
  'North South University',
  'BRAC University',
  'East West University',
  'Daffodil International University',
  'University of Asia Pacific',
  'Southeast University',
];
// Colleges under the National University are not in the redaction dictionary, as in real CVs.
export const NU_COLLEGES = [
  'Govt. Azizul Haque College',
  'Govt. Titumir College',
  'Rajshahi Govt. City College',
  'Govt. Brojomohun College',
];

export type Outcome = 'advance' | 'borderline' | 'decline' | 'ineligible' | 'no_text';

export type Synthetic = {
  index: number;
  email: string;
  /** In the script the candidate wrote their application in: Bangla for `bn`, Latin for `en`. */
  fullName: string;
  locale: 'bn' | 'en';
  phone: string;
  gender: 'female' | 'male' | 'other' | 'prefer_not';
  district: string;
  university: string;
  dateOfBirth: string;
  educationLevel: string;
  subject: string;
  passingYear: number;
  experienceYears: number;
  job: SeededJob;
  outcome: Outcome;
  eligibility: Eligibility;
  ratings: { id: string; rating: 0 | 1 | 2 | 3 | 4 }[];
  fitScore: number | null;
  aiBand: Band | null;
  /** Hours before `now` that the application was submitted. */
  hoursAgo: number;
};

/** Every rating combination for a rubric, grouped by the band it lands in. */
function combosByBand(job: SeededJob) {
  const { criteria } = job.config.screeningRubric;
  const groups: Record<Band, { id: string; rating: 0 | 1 | 2 | 3 | 4 }[][]> = {
    advance: [],
    borderline: [],
    decline: [],
  };
  const total = 5 ** criteria.length;
  for (let n = 0; n < total; n++) {
    let rest = n;
    const ratings = criteria.map((c) => {
      const rating = (rest % 5) as 0 | 1 | 2 | 3 | 4;
      rest = Math.floor(rest / 5);
      return { id: c.id, rating };
    });
    groups[
      bandFor(computeFitScore(ratings, job.config.screeningRubric), job.config.screeningThresholds)
    ].push(ratings);
  }
  return groups;
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

export function generateCandidates(count: number, seed: number, jobs: SeededJob[]): Synthetic[] {
  const r = rng(seed);
  const combos = jobs.map(combosByBand);
  return Array.from({ length: count }, (_, index) => {
    const job = r.int(jobs.length);
    const j = jobs[job]!;
    const given = r.pick(bnGiven);
    const family = r.pick(bnFamily);
    const locale = r.next() < 0.5 ? 'bn' : 'en';
    const latinGiven = r.next() < 0.2 ? r.pick(enGiven) : given.en;
    const fullName = locale === 'bn' ? `${given.bn} ${family.bn}` : `${latinGiven} ${family.en}`;
    const roll = r.next();
    const outcome: Outcome =
      roll < 0.1
        ? 'ineligible'
        : roll < 0.14
          ? 'no_text'
          : roll < 0.4
            ? 'decline'
            : roll < 0.55
              ? 'borderline'
              : 'advance';

    const rules = j.config.eligibility;
    let educationLevel = r.pick(['bachelor', 'bachelor', 'masters'] as const) as string;
    let subject = r.pick(j.subjects);
    let experienceYears = rules.minExperienceYears + r.int(5);
    if (outcome === 'ineligible') {
      // Break exactly the rule that this job has.
      if (rules.minEducationLevel === 'bachelor' && rules.allowedSubjects.length === 0)
        educationLevel = 'hsc';
      else if (rules.minExperienceYears > 0 && job === 1) experienceYears = 0;
      else if (rules.allowedSubjects.length) subject = 'History';
      else educationLevel = 'ssc';
    }
    const category = r.pick(['public', 'private', 'nu'] as const);
    const university = r.pick(
      category === 'public' ? PUBLIC : category === 'private' ? PRIVATE : NU_COLLEGES,
    );
    const dateOfBirth = `${1990 + r.int(14)}-${pad(1 + r.int(12), 2)}-${pad(1 + r.int(28), 2)}`;
    const passingYear = Number(dateOfBirth.slice(0, 4)) + 22 + r.int(3);
    const eligibility = checkEligibility(
      { educationLevel, subject, experienceYears, dateOfBirth },
      rules,
      j.closesAt,
    );

    const band: Band | null =
      outcome === 'advance' || outcome === 'borderline' || outcome === 'decline' ? outcome : null;
    const pool = band ? combos[job]![band] : [];
    if (band && pool.length === 0) throw new Error(`No rating combination reaches ${band} for ${j.slug}`);
    const ratings = band ? r.pick(pool) : [];
    return {
      index,
      email: `seed.c${pad(index + 1, 4)}@candidate.test`,
      fullName,
      locale,
      phone: `01${3 + r.int(7)}${pad(r.int(100_000_000), 8)}`,
      gender: r.pick(['female', 'male', 'female', 'male', 'other', 'prefer_not'] as const),
      // Cycle through the 64 districts so every one is represented.
      district: DISTRICTS[(index + seed) % DISTRICTS.length]!,
      university,
      dateOfBirth,
      educationLevel,
      subject,
      passingYear,
      experienceYears,
      job: j,
      outcome,
      eligibility,
      ratings,
      fitScore: band ? computeFitScore(ratings, j.config.screeningRubric) : null,
      aiBand: band,
      hoursAgo: 2 + r.int(24 * 18),
    };
  });
}
