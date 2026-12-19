/** Fixed viva rubric. Not yet reviewed by HR (see ADR-010 and the Plan 3 spec D6). */
export const VIVA_CRITERIA = ['knowledge', 'communication', 'problem_solving', 'role_fit'] as const;
export type VivaCriterion = (typeof VIVA_CRITERIA)[number];
export type Rating = 1 | 2 | 3 | 4 | 5;
export const RECOMMENDATIONS = ['advance', 'hold', 'not_advance'] as const;
/** Advisory only: it never changes an application's status. */
export type Recommendation = (typeof RECOMMENDATIONS)[number];
