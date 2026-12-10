/** A fictional employer: every name, number and address in the seed is invented. */
export const COMPANY = { name: 'Shapla Pharma Ltd.', domain: 'shapla.test' } as const;

export const POSITIONS = [
  {
    titleBn: 'মেডিকেল ইনফরমেশন অফিসার',
    titleEn: 'Medical Information Officer',
    grade: '9',
    accessLevel: 2,
    salaryMin: 28_000,
    salaryMax: 35_000,
  },
  {
    titleBn: 'ফিল্ড কাউন্সেলর',
    titleEn: 'Field Counsellor',
    grade: '10',
    accessLevel: 2,
    salaryMin: 22_000,
    salaryMax: 27_000,
  },
  {
    titleBn: 'প্রোডাকশন অফিসার',
    titleEn: 'Production Officer',
    grade: '8',
    accessLevel: 3,
    salaryMin: 32_000,
    salaryMax: 40_000,
  },
] as const;
