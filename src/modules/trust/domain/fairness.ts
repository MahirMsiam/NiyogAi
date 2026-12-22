export const MIN_GROUP = 10;
export const COHORT_STEP = 10;
export const DIMENSIONS = {
  gender: ['female', 'male', 'other', 'not_stated'],
  division: ['Barishal', 'Chattogram', 'Dhaka', 'Khulna', 'Mymensingh', 'Rajshahi', 'Rangpur', 'Sylhet'],
  university_type: ['public', 'private', 'national', 'foreign_other'],
} as const;
export type Dimension = keyof typeof DIMENSIONS;
/** Exact counts. Never leaves the trust module. */
export type GroupCount = { dimension: Dimension; group: string; n: number; passed: number };
/** What a page may see: no exact count, no exact rate. */
export type GroupLine = {
  group: string;
  state: 'highest' | 'ok' | 'warning' | 'too_few' | 'no_ratio' | 'not_compared';
  size: '10-19' | '20-49' | '50-99' | '100+' | null;
  ratePct: number | null; // a multiple of 5
  ratio: number | null; // a multiple of 0.05, rounded down
};
export type Comparison = {
  lines: Record<Dimension, GroupLine[]>;
  limit: number; // 0.8 by default
  breach: { dimension: Dimension; ratio: number } | null;
};

const MIN_STANDARD_ERRORS = 3;

const sizeRange = (n: number): GroupLine['size'] =>
  n >= 100 ? '100+' : n >= 50 ? '50-99' : n >= 20 ? '20-49' : '10-19';
const ratioStep = (low: GroupCount, high: GroupCount) =>
  Math.floor((20 * low.passed * high.n) / (low.n * high.passed)) / 20;
/** In whole numbers, so that rounding cannot turn exactly 0.8 into a warning. */
const below = (low: GroupCount, high: GroupCount, limitPct: number) =>
  100 * low.passed * high.n < limitPct * high.passed * low.n;

function standardErrorsApart(low: GroupCount, high: GroupCount): number {
  const pooled = (low.passed + high.passed) / (low.n + high.n);
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / low.n + 1 / high.n));
  return (high.passed / high.n - low.passed / low.n) / error;
}

function line(c: GroupCount, best: GroupCount | null, limitPct: number): GroupLine {
  const hidden = { group: c.group, size: null, ratePct: null, ratio: null };
  if (c.n < MIN_GROUP) return { ...hidden, state: 'too_few' };
  if (c.group === 'unmapped') return { ...hidden, state: 'not_compared', size: sizeRange(c.n) };
  const shown = { group: c.group, size: sizeRange(c.n), ratePct: Math.round((20 * c.passed) / c.n) * 5 };
  if (!best) return { ...shown, state: 'no_ratio', ratio: null };
  const highest = c.passed * best.n === best.passed * c.n;
  const state = highest ? 'highest' : below(c, best, limitPct) ? 'warning' : 'ok';
  return { ...shown, state, ratio: ratioStep(c, best) };
}

/** limitPct: a multiple of 5, from FAIRNESS_RATIO_LIMIT_PCT. */
export function compare(counts: GroupCount[], limitPct: number): Comparison {
  const lines: Comparison['lines'] = { gender: [], division: [], university_type: [] };
  let breach: Comparison['breach'] = null;
  let lowest = Infinity; // unrounded, so that the right dimension is named
  for (const dimension of Object.keys(DIMENSIONS) as Dimension[]) {
    const count = (group: string) =>
      counts.find((c) => c.dimension === dimension && c.group === group) ?? {
        dimension,
        group,
        n: 0,
        passed: 0,
      };
    const groups = DIMENSIONS[dimension].map(count);
    const compared = groups.filter((c) => c.n >= MIN_GROUP);
    const top = compared.reduce<GroupCount | null>(
      (a, c) => (!a || c.passed * a.n > a.passed * c.n ? c : a),
      null,
    );
    const best = compared.length >= 2 && top && top.passed > 0 ? top : null;
    // Always listed: a line that appears only when needed would tell that somebody is in it.
    const unmapped = dimension === 'gender' ? [] : [count('unmapped')];
    lines[dimension] = [...groups, ...unmapped].map((c) => line(c, best, limitPct));

    // D1 = B: every pair, not only against the highest, which may be a small lucky group.
    for (const low of compared)
      for (const high of compared) {
        // The limit test goes first: once it holds the rates differ, so the standard error is not 0.
        if (!below(low, high, limitPct) || standardErrorsApart(low, high) < MIN_STANDARD_ERRORS) continue;
        const ratio = (low.passed * high.n) / (low.n * high.passed);
        if (ratio >= lowest) continue;
        lowest = ratio;
        breach = { dimension, ratio: ratioStep(low, high) };
      }
  }
  return { lines, limit: limitPct / 100, breach };
}
