/** Text with identity removed. Only `redact` creates it, so AI scoring cannot take a raw CV. */
export type RedactedText = string & { readonly __brand: 'RedactedText' };

export type Known = {
  fullName: string;
  email: string;
  phone: string;
  university: string;
  district: string;
};
export type Dictionaries = { universities: string[]; districts: string[]; honorifics: string[] };

const ZW = '[\\u200C\\u200D]*';
const DIGIT = '[0-9০-৯]';
const GAP = '[ \\t.\\-]?';
// +88 optional, then 01[3-9] and eight more digits, in ASCII or Bangla numerals.
const PHONE = `(?<!${DIGIT})(?:\\+?(?:88|৮৮)${GAP})?[0০]?${GAP}[1১]${GAP}[3-9৩-৯](?:${GAP}${DIGIT}){8}(?!${DIGIT})`;
const ID = `(?<!${DIGIT})(?:${DIGIT}{17}|${DIGIT}{13}|${DIGIT}{10})(?!${DIGIT})`;
// The lookbehind stops the engine retrying from every letter of a long word (quadratic time).
const LOCAL = '[\\p{L}\\p{M}\\p{N}._%+\\-]';
const EMAIL = `(?<!${LOCAL})${LOCAL}+@[\\p{L}\\p{N}.\\-]+\\.\\p{L}{2,}`;
const LINK = '(?:https?://|www\\.|(?:linkedin|github|facebook)\\.com/)[^\\s,]+';

const WORD = '[\\p{L}\\p{M}\\p{N}]';
const lead = '^[\\t •*\\-]*';
/** A "Label: value" line, which would give away what the rubric must not see. */
const field = (labels: string) => `${lead}(?:${labels})\\s*[:：\\-–].*$`;
const LINES: [string, string][] = [
  [`${lead}(?:(?:present|permanent|mailing)\\s+)?address\\b.*$`, '[ADDRESS]'],
  [`${lead}(?:(?:বর্তমান|স্থায়ী)\\s+)?ঠিকানা.*$`, '[ADDRESS]'],
  [field("(?:father|mother|husband|spouse)(?:'?s)?(?:\\s+name)?"), '[FAMILY]'],
  [field('(?:পিতা|মাতা|স্বামী|বাবা|মা)(?:র)?(?:\\s+নাম)?'), '[FAMILY]'],
  [field('gender|sex|লিঙ্গ'), '[GENDER]'],
  [field('religion|ধর্ম'), '[RELIGION]'],
  [field('date\\s+of\\s+birth|DOB|জন্ম\\s*তারিখ'), '[DOB]'],
];

const isLatin = (s: string) => /^[\x20-\x7E]+$/.test(s);
const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Source matching `needle` with any spacing and stray zero-width joiners between its letters. */
function loose(needle: string): string {
  return needle
    .normalize('NFC')
    .replace(/[\u200C\u200D]/g, '')
    .trim()
    .split(/\s+/)
    .map((word) => [...word].map(escape).join(ZW))
    .join('\\s+');
}

/** Latin text matches whole words; Bangla matches anywhere, as endings attach to the word. */
const bounded = (needle: string) =>
  isLatin(needle) ? `(?<![\\p{L}\\p{N}])${loose(needle)}(?![\\p{L}\\p{N}])` : loose(needle);

export function redact(
  text: string,
  known: Known,
  dicts: Dictionaries,
): { text: RedactedText; replacements: number } {
  let out = text.normalize('NFC');
  let replacements = 0;
  const sub = (source: string, token: string, flags = 'giu') => {
    out = out.replace(new RegExp(source.normalize('NFC'), flags), () => {
      replacements++;
      return token;
    });
  };
  // Longest first, so "Dhaka University" goes before "Dhaka".
  const each = (needles: string[], token: string) =>
    needles
      .filter((n) => n.trim().length > 1)
      .sort((a, b) => b.length - a.length)
      .forEach((n) => sub(bounded(n), token));

  // Patterns before names: a name inside an email or link would otherwise break the match.
  sub(EMAIL, '[EMAIL]');
  if (known.email) sub(loose(known.email), '[EMAIL]');
  sub(LINK, '[LINK]');
  sub(PHONE, '[PHONE]');
  if (known.phone) sub(loose(known.phone), '[PHONE]');
  sub(ID, '[ID]');
  for (const [source, token] of LINES) sub(source, token, 'gimu');

  each([known.university, ...dicts.universities], '[UNIVERSITY]');

  const honorifics = new Set(dicts.honorifics.map((h) => h.normalize('NFC')));
  const name = known.fullName.normalize('NFC');
  each([name], '[NAME]');
  each(
    name.split(/[\s.]+/).filter((part) => part.length >= 3 && !honorifics.has(part)),
    '[NAME]',
  );

  each([known.district, ...dicts.districts], '[PLACE]');

  // "MS" and "MD" are degrees and "miss" is a verb, so these keep their case.
  for (const h of [...honorifics].sort((a, b) => b.length - a.length)) {
    const end = h.endsWith('.') || h.endsWith('ঃ') ? '' : `(?!${WORD})`;
    const flags = ['Ms', 'Md', 'Miss'].includes(h) ? 'gu' : 'giu';
    sub(`(?<!${WORD})${loose(h)}${end}[ \\t]*`, '', flags);
  }
  // Before a name there is no doubt that these are titles.
  sub(`(?<!${WORD})(?:MD|MS|MISS)[ \\t]+(?=\\[NAME\\])`, '', 'gu');
  // The CV goes to the model inside <cv> tags, so it must not be able to write any tag.
  out = out.replace(/</g, '‹').replace(/>/g, '›');
  return { text: out as RedactedText, replacements };
}
