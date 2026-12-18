import { describe, expect, it } from 'vitest';
import type { RedactedText } from '../../../screening/domain/redact';
import { loadPrompt } from '@/shared/ai/prompts';
import { voiceOutputFor, writtenOutputFor, type AnswerSpec } from './answers.schema';

const text = 'I would call the customer first and then log the delivery problem.' as RedactedText;
const specs: AnswerSpec[] = [{ id: 's1', criterionIds: ['a', 'b'], answer: text }];
const crit = (id: string, over = {}) => ({
  id,
  rating: 2,
  evidence: ['call the customer first'],
  reason: 'ok',
  ...over,
});
const written = (criteria: unknown[], extra = {}) => ({
  answers: [{ id: 's1', criteria, offTopic: false, ...extra }],
  instructionLikeContentDetected: false,
});
const voice = (criteria: unknown[]) => ({
  answers: [{ id: 's1', criteria }],
  instructionLikeContentDetected: false,
});

describe('written and voice output schemas', () => {
  const w = writtenOutputFor(specs);
  const v = voiceOutputFor(specs);
  it('accepts a complete, quoted answer (whitespace and case tolerant)', () => {
    expect(
      w.safeParse(written([crit('a'), crit('b', { evidence: ['LOG the  delivery problem'] })])).success,
    ).toBe(true);
    expect(v.safeParse(voice([crit('a'), crit('b', { rating: 0, evidence: [] })])).success).toBe(true);
  });
  it.each([
    ['unknown criterion id', [crit('a'), crit('zzz')]],
    ['missing criterion', [crit('a')]],
    ['duplicate criterion', [crit('a'), crit('a')]],
    ['evidence not in the answer', [crit('a'), crit('b', { evidence: ['never said this'] })]],
    ['rating above 0 without evidence', [crit('a'), crit('b', { evidence: [] })]],
    ['rating 1 or 3', [crit('a'), crit('b', { rating: 3 })]],
    ['extra key on a criterion', [crit('a'), crit('b', { score: 9 })]],
  ])('rejects %s', (_n, criteria) => {
    expect(w.safeParse(written(criteria)).success).toBe(false);
    expect(v.safeParse(voice(criteria)).success).toBe(false);
  });
  it('rejects extra top-level keys, a missing answer and an unknown answer id', () => {
    const ok = [crit('a'), crit('b')];
    expect(w.safeParse({ ...written(ok), score: 100 }).success).toBe(false);
    expect(w.safeParse({ ...written(ok), answers: [] }).success).toBe(false);
    expect(w.safeParse({ ...written(ok), answers: [{ ...written(ok).answers[0], id: 'x' }] }).success).toBe(
      false,
    );
  });
  it('requires offTopic for written but rejects it for voice', () => {
    const ok = [crit('a'), crit('b')];
    expect(w.safeParse({ ...written(ok), answers: [{ id: 's1', criteria: ok }] }).success).toBe(false);
    expect(
      v.safeParse(
        voice(ok.map((c) => c)) && { ...voice(ok), answers: [{ id: 's1', criteria: ok, offTopic: false }] },
      ).success,
    ).toBe(false);
  });
});

describe('scoring prompts', () => {
  it.each([
    ['written.score', '<answer>'],
    ['voice.score', '<transcript>'],
  ])('%s v1 loads and fences untrusted text', (id, tag) => {
    const p = loadPrompt(id, 1);
    expect(p).toMatchObject({ id, purpose: id });
    expect(p.system).toContain(tag);
  });
  it('voice prompt ignores accent, grammar, fillers and transcription errors', () => {
    expect(loadPrompt('voice.score', 1).system).toMatch(
      /accent[\s\S]*grammar[\s\S]*filler[\s\S]*transcription/i,
    );
  });
});

describe('fake script replies', () => {
  it('pass the output schemas for both purposes', async () => {
    const { fakeScript } = await import('@/shared/ai/fake-script');
    const rubric = [{ id: 'a' }, { id: 'b' }];
    const w = fakeScript(
      'written.score',
      JSON.stringify({ scenarios: [{ id: 's1', rubric, answer: `<answer>\n${text}\n</answer>` }] }),
    );
    const v = fakeScript(
      'voice.score',
      JSON.stringify({
        questions: [{ id: 's1', rubric, transcript: `<transcript>\n${text}\n</transcript>` }],
      }),
    );
    expect(writtenOutputFor(specs).safeParse(JSON.parse(w)).success).toBe(true);
    expect(voiceOutputFor(specs).safeParse(JSON.parse(v)).success).toBe(true);
  });
});
