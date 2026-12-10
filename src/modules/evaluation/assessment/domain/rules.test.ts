import { describe, expect, it } from 'vitest';
import { combine } from './combine';
import { drawQuestions } from './draw';
import { markMcq } from './marking';
import { deadlineFor, isOpen, STAGE_MINUTES } from './timer';

// 5 topics x 9 questions.
const bank = Array.from({ length: 45 }, (_, i) => ({ id: `q${i}`, topic: `t${i % 5}` }));
const topicOf = new Map(bank.map((q) => [q.id, q.topic]));

describe('UNIT-ASM-DRAW', () => {
  it('same seed gives the same 15 ids, whatever order the bank arrives in', () => {
    const first = drawQuestions(bank, 15, 'seed-a');
    expect(new Set(first).size).toBe(15);
    expect(drawQuestions([...bank].reverse(), 15, 'seed-a')).toEqual(first);
  });
  it('a different seed gives a different order', () => {
    expect(drawQuestions(bank, 15, 'seed-b')).not.toEqual(drawQuestions(bank, 15, 'seed-a'));
  });
  it('each of 5 topics contributes exactly 3', () => {
    const topics = drawQuestions(bank, 15, 'seed-a').map((id) => topicOf.get(id));
    for (let t = 0; t < 5; t++) expect(topics.filter((x) => x === `t${t}`)).toHaveLength(3);
  });
  it('keeps drawing from the other topics when one runs out', () => {
    const uneven = [{ id: 'only', topic: 'small' }, ...bank.filter((q) => q.topic === 't0')];
    const drawn = drawQuestions(uneven, 10, 'seed-a');
    expect(new Set(drawn).size).toBe(10);
    expect(drawn).toContain('only');
  });
  it('throws when the bank is smaller than count', () => {
    expect(() => drawQuestions(bank.slice(0, 14), 15, 'seed-a')).toThrow();
  });
});

describe('UNIT-ASM-MARK', () => {
  const drawn = bank.slice(0, 15).map((q) => q.id);
  const key = new Map(bank.map((q) => [q.id, 1]));
  const right = (n: number) => new Map(drawn.slice(0, n).map((id) => [id, 1]));

  it('12 of 15 correct is 80', () => {
    const answers = right(12);
    for (const id of drawn.slice(12)) answers.set(id, 0);
    expect(markMcq(drawn, key, answers)).toBe(80);
  });
  it('an unanswered question counts as wrong', () => {
    expect(markMcq(drawn, key, right(12))).toBe(80);
  });
  it('an unanswered question missing from the key is not correct', () => {
    expect(markMcq(['unknown'], key, new Map())).toBe(0);
  });
  it('an answer for an undrawn id is ignored', () => {
    expect(markMcq(drawn, key, right(12).set('q40', 1))).toBe(80);
  });
  it('nothing drawn is 0', () => {
    expect(markMcq([], key, new Map())).toBe(0);
  });
});

describe('UNIT-ASM-COMBINE', () => {
  const w = { s1: 30, s2: 30, s3: 40 };
  it('weights the three stages', () => {
    expect(combine({ 1: 80, 2: 60, 3: 70 }, w)).toBe(70);
  });
  it('rounds to a whole number', () => {
    expect(combine({ 1: 71, 2: 70, 3: 70 }, w)).toBe(70);
    expect(combine({ 1: 70, 2: 70, 3: 71.25 }, w)).toBe(71);
  });
});

describe('UNIT-ASM-TIMER', () => {
  const d = new Date('2027-01-01T00:00:00Z');
  const after = (ms: number) => new Date(d.getTime() + ms);

  it('gives each stage its minutes', () => {
    expect(STAGE_MINUTES).toEqual({ 1: 20, 2: 25, 3: 20 });
    expect(deadlineFor(1, d)).toEqual(after(20 * 60_000));
    expect(deadlineFor(2, d)).toEqual(after(25 * 60_000));
    expect(deadlineFor(3, d)).toEqual(after(20 * 60_000));
  });
  it('is closed at the deadline itself', () => {
    expect(isOpen(d, after(-1))).toBe(true);
    expect(isOpen(d, d)).toBe(false);
  });
  it('stays open inside the grace period only', () => {
    expect(isOpen(d, after(299_999), 300_000)).toBe(true);
    expect(isOpen(d, after(300_000), 300_000)).toBe(false);
  });
});
