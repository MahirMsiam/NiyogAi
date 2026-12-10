import patterns from '../../../../../eval/inject/patterns.json';

const RULES = patterns.map((p) => new RegExp(p.normalize('NFC'), 'iu'));

/** A second opinion beside the model's own flag. It informs HR; it never changes a score. */
export function detectInjection(text: string): boolean {
  const flat = text
    .normalize('NFC')
    .replace(/[\u200C\u200D]/g, '')
    .replace(/\s+/g, ' ');
  return RULES.some((rule) => rule.test(flat));
}
