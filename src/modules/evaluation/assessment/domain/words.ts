const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Counts word-like segments (Unicode UAX 29), so Bangla, digits and punctuation are handled without a regex. */
export function countWords(text: string): number {
  let n = 0;
  for (const s of segmenter.segment(text)) if (s.isWordLike) n++;
  return n;
}
