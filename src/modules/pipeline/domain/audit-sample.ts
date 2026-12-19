const RATE = 0.05;

/** Seeded PRNG (FNV-1a seed into mulberry32) so a re-run of the same day draws the same sample. */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** max(1, ceil(5%)) of the ids, [] for none. Deterministic in (id set, seed). */
export function pickSample(decisionIds: string[], seed: string): string[] {
  if (decisionIds.length === 0) return [];
  const pool = [...new Set(decisionIds)].sort();
  const n = Math.max(1, Math.ceil(pool.length * RATE));
  const next = rng(seed);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(next() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, n);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** The Asia/Dhaka calendar day before `at`, as YYYY-MM-DD (cron draws yesterday's decisions). */
export function previousDhakaDay(at: Date): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(at);
  return new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/** [start, end) instants of a Dhaka day; Bangladesh has no DST so the offset is a fixed +06:00. */
export function dhakaDayRange(day: string): { start: Date; end: Date } | null {
  if (!DAY_RE.test(day)) return null;
  const start = new Date(`${day}T00:00:00+06:00`);
  if (Number.isNaN(start.getTime())) return null;
  return { start, end: new Date(start.getTime() + DAY_MS) };
}
