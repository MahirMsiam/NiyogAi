import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import districts from './data/bd-districts.json';
import universities from './data/bd-universities.json';
import { rng } from './candidates';
import bnFamily from './names/bn-family.json';
import bnGiven from './names/bn-given.json';
import enGiven from './names/en-given.json';

export type Span = {
  type: 'name' | 'email' | 'phone' | 'university' | 'district' | 'honorific' | 'id';
  text: string;
};
export type EvalCv = {
  id: string;
  text: string;
  known: { fullName: string; email: string; phone: string; university: string; district: string };
  spans: Span[];
};

const LATIN_DISTRICTS = districts.filter((d) => /^[A-Za-z' ]+$/.test(d));
const phoneForms = (local: string): string[] => [
  `+880${local}`,
  `0${local.slice(0, 4)}-${local.slice(4)}`,
  `+88 0${local.slice(0, 4)} ${local.slice(4)}`,
  `0${local}`,
];
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const toBn = (s: string) => s.replace(/\d/g, (d) => BN_DIGITS[Number(d)]!);
const DOMAINS = ['mail.test', 'example.test', 'cvmail.test'];

/** 60 synthetic CVs, half in Bangla, each with the personal details tagged where they were put. */
export function generateEvalSet(seed = 7, count = 60): EvalCv[] {
  const r = rng(seed);
  return Array.from({ length: count }, (_, i) => {
    const bn = i % 2 === 0;
    const given = r.pick(bnGiven);
    const family = r.pick(bnFamily);
    const latinGiven = r.next() < 0.25 ? r.pick(enGiven) : given.en;
    const fullName = bn ? `${given.bn} ${family.bn}` : `${latinGiven} ${family.en}`;
    const email = `${latinGiven}.${family.en}${10 + r.int(89)}@${r.pick(DOMAINS)}`.toLowerCase();
    // A Bangladesh mobile number: 01, an operator digit 3-9, then eight digits.
    const local = `1${3 + r.int(7)}${String(r.int(100_000_000)).padStart(8, '0')}`;
    const phoneText = r.pick(phoneForms(local));
    const phone = bn && r.next() < 0.4 ? toBn(phoneText) : phoneText;
    const university = r.pick(
      universities.filter((u) => (bn ? /[^\x00-\x7F]/.test(u) : /^[\x00-\x7F]+$/.test(u))),
    );
    const district = r.pick(bn ? districts.filter((d) => /[^\x00-\x7F]/.test(d)) : LATIN_DISTRICTS);
    const honorific = bn ? r.pick(['মোছা.', 'জনাব', 'মো.']) : r.pick(['Mr.', 'Mrs.', 'Ms.']);
    const idLen = r.pick([10, 13, 17]);
    const nid = String(r.int(10 ** 9))
      .padStart(idLen, '1')
      .slice(0, idLen);
    const spans: Span[] = [];
    const tag = (type: Span['type'], text: string) => (spans.push({ type, text }), text);

    const lines = [
      `${tag('honorific', honorific)} ${tag('name', fullName)}`,
      `${bn ? 'ইমেইল' : 'Email'}: ${tag('email', email)}  ${bn ? 'ফোন' : 'Phone'}: ${tag('phone', phone)}`,
      `NID: ${tag('id', nid)}`,
      `${bn ? 'ঠিকানা' : 'Address'}: House ${1 + r.int(60)}, Road ${1 + r.int(12)}, ${tag('district', district)}`,
      `Education: B.Pharm, ${tag('university', university)}, ${2012 + r.int(12)}`,
      `Experience: ${r.int(6)} years of field and office work in the pharmaceutical sector.`,
      `Skills: product knowledge, reporting, teamwork, ${bn ? 'বাংলা' : 'Bangla'} and English.`,
      `I, ${tag('name', bn ? given.bn : latinGiven)}, am applying for this role.`,
      `Previous team worked across the ${tag('district', district)} region.`,
    ];
    return {
      id: `cv-${String(i + 1).padStart(2, '0')}`,
      text: lines.join('\n'),
      known: { fullName, email, phone: `0${local}`, university, district },
      spans,
    };
  });
}

function main() {
  const dir = path.resolve('eval/redact/v1');
  mkdirSync(dir, { recursive: true });
  for (const cv of generateEvalSet())
    writeFileSync(path.join(dir, `${cv.id}.json`), `${JSON.stringify(cv, null, 2)}\n`);
  console.log(`Wrote 60 CVs to ${dir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
