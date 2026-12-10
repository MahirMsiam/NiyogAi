import type { Purpose } from './types';

/**
 * Canned replies for AI_FAKE=1 (dev and test only): rates every screening criterion 4, or the
 * number after "FAKE-RATING:" in the CV, and quotes a real line of the CV as evidence.
 */
export function fakeScript(purpose: Purpose, input: string): string {
  if (purpose !== 'screening.fit') throw new Error(`No fake reply for ${purpose}`);
  const { rubric, redactedCv } = JSON.parse(input) as { rubric: { id: string }[]; redactedCv: string };
  const cv = redactedCv.replace(/^<cv>\n|\n<\/cv>$/g, '');
  const rating = Number(/FAKE-RATING:\s*([0-4])/.exec(cv)?.[1] ?? 4);
  const line = cv
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3)
    .sort((a, b) => b.length - a.length)[0];
  const quote = line?.slice(0, 100).trim();
  return JSON.stringify({
    criteria: rubric.map((c) => ({
      id: c.id,
      rating: quote ? rating : 0,
      evidence: quote ? [quote] : [],
      reason: 'Fake AI reply for local tests.',
    })),
    insufficientInformation: false,
    instructionLikeContentDetected: false,
  });
}
