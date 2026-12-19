import { VIVA_CRITERIA, type Rating, type VivaCriterion } from './rubric';

/** Mean rating per criterion across the sheets, rounded to one decimal. An empty list gives zeros. */
export function averageRatings(
  sheets: { ratings: Record<VivaCriterion, Rating> }[],
): Record<VivaCriterion, number> {
  const out = {} as Record<VivaCriterion, number>;
  for (const c of VIVA_CRITERIA) {
    const sum = sheets.reduce((s, x) => s + x.ratings[c], 0);
    out[c] = sheets.length ? Math.round((sum / sheets.length) * 10) / 10 : 0;
  }
  return out;
}
