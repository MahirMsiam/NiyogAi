import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assessmentAttempts,
  assessmentResults,
  responses,
} from '@/modules/evaluation/assessment/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { fixedClock, newId } from '@/shared/kernel';
import { runSeed } from '../../../seed';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createJobs, TEMPLATE_DEFAULTS, validateJobConfig, type Jobs, type Question } from './index';
import { jobPostings, questions } from './infrastructure/schema';

let t: TestDb;
let jobs: Jobs;
let jobIds: string[];
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const seed = () =>
  runSeed({
    db: t.db,
    appEnv: 'test',
    candidates: 0,
    seed: 42,
    now: clock.now(),
    dataEncryptionKey: Buffer.alloc(32, 7).toString('base64'),
  });

beforeAll(async () => {
  t = await startTestDb();
  await seed();
  jobs = createJobs({
    db: t.db,
    clock,
    audit: createAuditWriter(clock),
    publisher: { publish: async () => {} },
  });
  jobIds = (await t.db.select({ id: jobPostings.id }).from(jobPostings)).map((j) => j.id);
});
afterAll(async () => t?.stop());

const mcqs = (qs: Question[]) => qs.filter((q) => q.kind === 'mcq');
const open = (qs: Question[]) => qs.filter((q) => q.kind !== 'mcq');
const bangla = /[ঀ-৿]/;

describe('question bank', () => {
  it('gives each job at least 45 bilingual MCQs over at least 5 topics', async () => {
    expect(jobIds).toHaveLength(3);
    for (const id of jobIds) {
      const bank = mcqs(await jobs.getQuestions(id, 'mcq'));
      expect(bank.length).toBeGreaterThanOrEqual(45);
      expect(new Set(bank.map((q) => q.topic)).size).toBeGreaterThanOrEqual(5);
      for (const q of bank) {
        for (const options of [q.optionsBn, q.optionsEn]) {
          expect(options).toHaveLength(4);
          expect(new Set(options).size, q.textEn).toBe(4);
        }
        expect(Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4).toBe(true);
        expect(q.textBn).toMatch(bangla);
      }
      // The right answer must not sit in one predictable position.
      for (const position of [0, 1, 2, 3])
        expect(bank.filter((q) => q.correct === position).length / bank.length).toBeLessThanOrEqual(0.4);
      expect(new Set(bank.map((q) => q.textEn)).size).toBe(bank.length);
    }
  });

  it('option length does not give the answer away', async () => {
    for (const id of jobIds) {
      const bank = mcqs(await jobs.getQuestions(id, 'mcq'));
      for (const lang of ['optionsEn', 'optionsBn'] as const) {
        const share = (isTell: (key: number, others: number[]) => boolean) =>
          bank.filter((q) => {
            const lengths = q[lang].map((o) => o.length);
            const [key] = lengths.splice(q.correct, 1);
            return isTell(key!, lengths);
          }).length / bank.length;
        expect
          .soft(
            share((key, others) => key > Math.max(...others)),
            `${lang} longest`,
          )
          .toBeLessThanOrEqual(0.35);
        expect
          .soft(
            share((key, others) => key < Math.min(...others)),
            `${lang} shortest`,
          )
          .toBeLessThanOrEqual(0.35);
      }
    }
  });

  it('gives each job exactly 2 scenarios and 5 voice questions, in order', async () => {
    for (const id of jobIds) {
      const scenarios = open(await jobs.getQuestions(id, 'scenario'));
      const voice = open(await jobs.getQuestions(id, 'voice'));
      expect(scenarios.map((q) => q.position)).toEqual([1, 2]);
      expect(voice.map((q) => q.position)).toEqual([1, 2, 3, 4, 5]);
    }
  });

  it('every rubric sums to 100 and scores content only (ASM-05)', async () => {
    for (const id of jobIds) {
      for (const kind of ['scenario', 'voice'] as const) {
        for (const q of open(await jobs.getQuestions(id, kind))) {
          expect(q.textBn).toMatch(bangla);
          // The seed inserts rubrics unchecked, so hold them to the same schema as a job's rubric.
          const valid = validateJobConfig({
            ...TEMPLATE_DEFAULTS,
            eligibility: { minEducationLevel: 'hsc', allowedSubjects: [], minExperienceYears: 0 },
            screeningRubric: q.rubric,
          });
          expect(valid.ok, q.textEn).toBe(true);
          expect(q.rubric.criteria.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
          for (const c of q.rubric.criteria) {
            const wording = [c.labelBn, c.labelEn, ...Object.values(c.descriptors)].join(' ');
            expect(wording).not.toMatch(/fluency|accent|grammar|উচ্চারণ|ব্যাকরণ/i);
          }
        }
      }
    }
  });

  it('a retired question leaves the bank but can still be read by id', async () => {
    const [first, second] = await jobs.getQuestions(jobIds[0]!, 'voice');
    await t.db.update(questions).set({ retired: true }).where(eq(questions.id, first!.id));
    expect((await jobs.getQuestions(jobIds[0]!, 'voice')).map((q) => q.id)).not.toContain(first!.id);
    const byId = await jobs.getQuestionsByIds([second!.id, first!.id]);
    expect(byId.map((q) => q.id)).toEqual([second!.id, first!.id]);
    expect(await jobs.getQuestionsByIds([])).toEqual([]);
  });
});

describe('assessment tables', () => {
  const applicationId = newId();
  const attempt = {
    applicationId,
    stage: 1 as const,
    questionIds: [newId()],
    startedAt: clock.now(),
    deadlineAt: clock.now(),
  };

  it('allows one attempt per stage and one response per question', async () => {
    const [row] = await t.db.insert(assessmentAttempts).values(attempt).returning();
    expect(row).toMatchObject({ status: 'in_progress', integrity: {} });
    await expect(t.db.insert(assessmentAttempts).values(attempt)).rejects.toMatchObject({
      cause: { code: '23505' },
    });
    const response = { attemptId: row!.id, questionId: attempt.questionIds[0]!, choice: 2 };
    await t.db.insert(responses).values(response);
    await expect(t.db.insert(responses).values(response)).rejects.toMatchObject({
      cause: { code: '23505' },
    });
  });

  it('keeps one result per application', async () => {
    await t.db.insert(assessmentResults).values({ applicationId, combined: 70 });
    await expect(t.db.insert(assessmentResults).values({ applicationId })).rejects.toMatchObject({
      cause: { code: '23505' },
    });
  });

  it('reseeding replaces the bank without leaving old questions behind', async () => {
    const before = (await t.db.select({ id: questions.id }).from(questions)).length;
    await seed();
    expect(await t.db.select({ id: questions.id }).from(questions)).toHaveLength(before);
  });
});
