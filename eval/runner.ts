import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { redact } from '@/modules/evaluation/screening/domain/redact';
import districts from '../seed/data/bd-districts.json';
import honorifics from '../seed/data/honorifics.json';
import universities from '../seed/data/bd-universities.json';
import type { EvalCv } from '../seed/eval-redact';

const clean = (s: string) => s.normalize('NFC').replace(/[‌‍]/g, '').toLowerCase();
const edges = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;
/** Names are checked word by word; everything else as one piece, so "of" in a university name is not a leak. */
const pieces = (s: EvalCv['spans'][number]) =>
  s.type === 'name'
    ? clean(s.text)
        .split(/\s+/)
        .map((t) => t.replace(edges, ''))
        .filter(Boolean)
    : [clean(s.text)];

export type RedactEvalResult = {
  cvs: number;
  tokens: number;
  removed: number;
  rate: number;
  fullNamesLeft: number;
  failures: { id: string; type: string; token: string }[];
};

/** Runs the real `redact` over every tagged CV and counts what is still readable. */
export function runRedactEval(dir = path.resolve('eval/redact/v1')): RedactEvalResult {
  const result: RedactEvalResult = { cvs: 0, tokens: 0, removed: 0, rate: 0, fullNamesLeft: 0, failures: [] };
  for (const f of readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    const cv = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as EvalCv;
    const out = clean(redact(cv.text, cv.known, { universities, districts, honorifics }).text);
    result.cvs++;
    for (const span of cv.spans)
      for (const token of pieces(span)) {
        result.tokens++;
        if (out.includes(token)) result.failures.push({ id: cv.id, type: span.type, token });
        else result.removed++;
      }
    if (out.includes(clean(cv.known.fullName))) result.fullNamesLeft++;
  }
  result.rate = result.tokens ? result.removed / result.tokens : 0;
  return result;
}
