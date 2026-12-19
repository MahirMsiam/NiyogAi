import type { FeedbackReport } from './template-report';

const RUN = 8;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Lower-cased words without punctuation. Digit script, apostrophe style and invisible characters vary by keyboard. */
const words = (text: string): string[] => {
  const folded = text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u2018\u2019\u02BC\uFF07]/g, "'")
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - '০'.charCodeAt(0)))
    .toLowerCase();
  return Array.from(segmenter.segment(folded))
    .filter((s) => s.isWordLike)
    .map((s) => s.segment);
};

const runs = (text: string): string[] => {
  const w = words(text);
  return Array.from({ length: Math.max(0, w.length - RUN + 1) }, (_, i) => w.slice(i, i + RUN).join(' '));
};

/** True when any text in the report shares 8 consecutive words with any bank text. */
export function leaksBank(report: FeedbackReport, bankTexts: string[]): boolean {
  const bank = new Set(bankTexts.flatMap(runs));
  return [
    report.summary,
    ...report.strengths,
    ...report.improvements.flatMap((i) => [i.area, i.action]),
    ...report.practiceSuggestions,
  ].some((text) => runs(text).some((run) => bank.has(run)));
}
