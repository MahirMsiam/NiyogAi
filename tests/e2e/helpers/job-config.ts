/** A valid job config with one criterion; `thresholds` decides which band a given rating lands in. */
export const jobConfig = (screeningThresholds = { advanceMin: 70, declineBelow: 65 }) => ({
  eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 0 },
  screeningRubric: {
    criteria: [
      {
        id: 'field_sales',
        labelBn: 'ক্ষেত্র বিক্রয়',
        labelEn: 'Field sales',
        weight: 100,
        descriptors: { 0: 'none', 2: 'some', 4: 'strong' },
      },
    ],
  },
  screeningThresholds,
  assessmentThresholds: { advanceMin: 70, declineBelow: 65 },
  stageWeights: { s1: 30, s2: 30, s3: 40 },
  assessmentWindowDays: 5,
});
