import type { FeedbackReport } from './template-report';

const RUN = 8;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Lower-cased words without punctuation. Zero-width joiners and apostrophe style vary by keyboard. */
const words = (text: string): string[] =>
  Array.from(
    segmenter.segment(
      text
        .normalize('NFC')
        .replace(/[\u200C\u200D]/g, '')
        .replace(/’/g, "'")
        .toLowerCase(),
    ),
  )
    .filter((s) => s.isWordLike)
    .map((s) => s.segment);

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
