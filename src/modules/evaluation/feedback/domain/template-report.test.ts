import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '@/shared/kernel';
import { leaksBank } from './leak-check';
import { templateReport, type CriterionResult } from './template-report';

/** Every string in the seeded question banks: questions, options, scenarios, rubrics. */
const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
const bank = readdirSync('seed/questions').flatMap((f) =>
  strings(JSON.parse(readFileSync(`seed/questions/${f}`, 'utf8'))),
);

const criteria: CriterionResult[] = [
  { label: 'Empathy', ratingBand: 'strong' },
  { label: 'Accuracy', ratingBand: 'ok' },
  { label: 'Structure', ratingBand: 'weak' },
  { label: 'Examples', ratingBand: 'weak' },
  { label: 'Planning', ratingBand: 'weak' },
  { label: 'Follow-up', ratingBand: 'weak' },
];

describe.each(LOCALES)('template report (%s)', (language) => {
  const full = templateReport({ language, criteria, practiceTopics: ['Counselling'] });
  const empty = templateReport({ language, criteria: [], practiceTopics: [] });

  it.each([
    ['rubric results', full],
    ['no rubric results', empty],
  ])('is complete with %s', (_, r) => {
    expect(r).toMatchObject({ language, source: 'template' });
    expect(r.strengths).toHaveLength(2);
    expect(r.improvements).toHaveLength(3);
    expect(new Set(r.improvements.map((i) => i.action)).size).toBe(3);
    expect(r.practiceSuggestions.length).toBeGreaterThan(0);
    expect(r.summary.split(/\s+/).length).toBeLessThanOrEqual(60);
  });

  it('is written in the requested language', () => {
    expect(/[\u0980-\u09FF]/.test(JSON.stringify(empty))).toBe(language === 'bn');
  });

  it('does not leak the question bank', () => {
    expect(bank.length).toBeGreaterThan(100);
    expect(leaksBank(full, bank)).toBe(false);
    expect(leaksBank(empty, bank)).toBe(false);
  });

  it('improves the weakest areas and never praises a weak one', () => {
    const areas = full.improvements.map((i) => i.area);
    expect(areas).toEqual(['Structure', 'Examples', 'Planning']);
    expect(full.strengths).toEqual(['Empathy', 'Accuracy']);
  });

  it('fills up with general advice when few areas need work', () => {
    const r = templateReport({ language, criteria: criteria.slice(0, 3), practiceTopics: [] });
    const areas = r.improvements.map((i) => i.area);
    expect(areas[0]).toBe('Structure');
    expect(areas).toHaveLength(3);
    // an area already listed as a strength is not also listed as one to improve
    expect(areas.filter((a) => r.strengths.includes(a))).toEqual([]);
  });
});

describe('template report duplicates', () => {
  // exact seed labelBn values that are also general filler areas
  const role = 'পদটি সম্পর্কে ধারণা';
  const example = 'বাস্তব উদাহরণ';
  const build = (criteria: CriterionResult[]) =>
    templateReport({ language: 'bn', criteria, practiceTopics: [] });
  const expectDistinct = (r: ReturnType<typeof build>) => {
    const all = [...r.strengths, ...r.improvements.map((i) => i.area)];
    expect(r.improvements).toHaveLength(3);
    expect(new Set(all).size).toBe(all.length);
  };

  it('never suggests improving a strength through general advice', () => {
    const r = build([
      { label: role, ratingBand: 'strong' },
      { label: example, ratingBand: 'strong' },
    ]);
    expect(r.strengths).toEqual([role, example]);
    expectDistinct(r);
  });

  it('does not repeat a weak area as general advice', () => {
    const r = build([
      { label: role, ratingBand: 'weak' },
      { label: example, ratingBand: 'weak' },
    ]);
    expect(r.improvements.slice(0, 2).map((i) => i.area)).toEqual([role, example]);
    expectDistinct(r);
  });

  it('lists a repeated input label once', () => {
    const strong: CriterionResult = { label: 'ক', ratingBand: 'strong' };
    const weak: CriterionResult = { label: 'খ', ratingBand: 'weak' };
    const r = build([strong, strong, weak, weak]);
    expect(r.strengths[0]).toBe('ক');
    expect(r.improvements[0]?.area).toBe('খ');
    expectDistinct(r);
  });
});
