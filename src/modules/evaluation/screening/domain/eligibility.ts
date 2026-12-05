/** Structural copies of the job config types: domain code imports only the kernel. */
const LEVELS = ['ssc', 'hsc', 'diploma', 'bachelor', 'masters', 'phd'];

export type EligibilityRules = {
  minEducationLevel: string;
  allowedSubjects: string[];
  minExperienceYears: number;
  maxAgeYears?: number;
};

export type Answers = {
  educationLevel: string;
  subject: string;
  experienceYears: number;
  dateOfBirth?: string | null;
};

export type FailedRule = 'min_education' | 'subject' | 'min_experience' | 'max_age';
export type Eligibility = { eligible: boolean; failed: FailedRule[] };

const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Whole years of age on the calendar date `asOf` falls on in Dhaka. */
function ageOn(dateOfBirth: string, asOf: Date): number {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(asOf);
  const years = Number(day.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return day.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}

export function checkEligibility(a: Answers, rules: EligibilityRules, asOf: Date): Eligibility {
  const failed: FailedRule[] = [];
  if (LEVELS.indexOf(a.educationLevel) < LEVELS.indexOf(rules.minEducationLevel))
    failed.push('min_education');
  if (rules.allowedSubjects.length && !rules.allowedSubjects.map(norm).includes(norm(a.subject)))
    failed.push('subject');
  if (a.experienceYears < rules.minExperienceYears) failed.push('min_experience');
  if (rules.maxAgeYears !== undefined && (!a.dateOfBirth || ageOn(a.dateOfBirth, asOf) > rules.maxAgeYears))
    failed.push('max_age');
  return { eligible: failed.length === 0, failed };
}
