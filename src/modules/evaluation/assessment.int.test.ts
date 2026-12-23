import { createPauses } from '@/modules/trust';
import { Client } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createJobs, TEMPLATE_DEFAULTS, type Jobs } from '@/modules/jobs';
import { questions } from '@/modules/jobs/infrastructure/schema';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { createFakeTransport, createGateway, type SttPort } from '@/shared/ai';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createJobsRuntime, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { DomainError, SYSTEM, type Result } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { buildAiConfig } from '../../../ai.config';
import { FORM } from '../../../tests/helpers/cv';
import { CV_LINES, pdf } from '../../../tests/helpers/cv-fixtures';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { assessmentAttempts, assessmentResults, responses } from './assessment/infrastructure/schema';
import type { SessionUser } from '@/modules/identity';
import { assessmentQueue, staffQueue } from '@/modules/pipeline';
import {
  createAssessmentReader,
  createAssessmentSummaries,
  createScreeningSummaries,
  createEvaluation,
  createScreeningReader,
  type Assessment,
  type Evaluation,
  type Stage,
  type StageView,
} from './index';

const INVITED = new Date('2026-11-27T10:00:00.000Z');
const CLOSES = new Date('2026-12-02T10:00:00.000Z');
const MIN = 60_000;
const at = (base: Date, ms: number) => new Date(base.getTime() + ms);

let now = INVITED;
const clock = { now: () => now };

let t: TestDb;
let rt: JobsRuntime | undefined;
let pipeline: Pipeline;
let jobs: Jobs;
let assessment: Assessment;
let evaluationApi: Evaluation;
let reader: ReturnType<typeof createAssessmentReader>;
let audit: ReturnType<typeof createAuditWriter>;
let id: string;
let sttScript: SttPort['transcribe'] = async () => {
  throw new Error('No STT in this test');
};

const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};
const stranger = { id: '00000000-0000-4000-8000-0000000000c2' };

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
afterEach(async () => {
  await rt?.stop();
  rt = undefined;
});

const take = <T>(r: Result<T>): T => {
  if (!r.ok) throw r.error;
  return r.value;
};
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);

/** A published job with a question bank, and one application just invited to the assessment. */
async function setup() {
  now = INVITED;
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE jobs.questions, jobs.job_config_versions, jobs.job_postings, jobs.positions,
     pipeline.decisions, pipeline.applications, pipeline.candidates, storage.files, notify.emails,
     evaluation.assessment_attempts, evaluation.assessment_results, evaluation.accommodations CASCADE`,
  );
  await c.query('DELETE FROM pgboss.job');
  await c.end();

  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  audit = createAuditWriter(clock);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  jobs = createJobs({ db: t.db, clock, audit, publisher: rt.publisher });
  const files = createFileStore(t.db);
  pipeline = createPipeline({ db: t.db, clock, audit, publisher: rt.publisher, notify, jobs, files });
  const aiConfig = buildAiConfig({ dataClass: 'synthetic', appEnv: 'test', keys: { GROQ_API_KEY: 'k' } });
  const evaluation = createEvaluation({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    pipeline,
    files,
    pauses: createPauses({ db: t.db, clock, audit }),
    llm: createGateway({ db: t.db, config: aiConfig, clock, transport: createFakeTransport(() => '') }),
    stt: { transcribe: async (req) => sttScript(req) },
    aiConfig,
    emailOf: async () => rahim.email,
    appUrl: 'http://niyog.test',
  });
  evaluation.register(rt);
  assessment = evaluation.assessment;
  evaluationApi = evaluation;
  reader = createAssessmentReader({ db: t.db, jobs, pipeline, emailOf: async () => rahim.email });
  rt.registerHandler('test.sink', 'AssessmentSubmitted', async () => {});
  // No worker: each test delivers the timer events itself, at the time it chooses.
  await rt.start({ worker: false });

  const pos = take(
    await jobs.createPosition(admin, {
      titleBn: 'পদ',
      titleEn: 'Officer',
      grade: '9',
      accessLevel: 2,
      salaryMin: 1,
      salaryMax: 2,
    }),
  );
  const job = take(
    await jobs.createJob(admin, {
      positionId: pos.id,
      slug: 'mio',
      titleBn: 'পদ',
      titleEn: 'Officer',
      descriptionBn: 'x',
      descriptionEn: 'x',
      location: 'Dhaka',
      vacancies: 1,
      opensAt: new Date('2026-11-01T00:00:00Z'),
      closesAt: new Date('2026-12-31T18:00:00Z'),
    }),
  );
  const rubric = {
    criteria: [
      { id: 'k', labelBn: 'a', labelEn: 'Sales', weight: 100, descriptors: { 0: 'a', 2: 'b', 4: 'c' } },
    ],
  };
  take(
    await jobs.setJobConfig(admin, job.id, {
      eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 0 },
      screeningRubric: rubric,
      ...TEMPLATE_DEFAULTS,
    }),
  );
  await jobs.publishJob(admin, job.id);
  const base = { jobPostingId: job.id, textBn: 'প্রশ্ন', textEn: 'Which one is correct?' };
  await t.db.insert(questions).values([
    ...Array.from({ length: 45 }, (_, i) => ({
      ...base,
      kind: 'mcq' as const,
      topic: `t${i % 5}`,
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['a', 'b', 'c', 'd'],
      correct: 1,
    })),
    ...[1, 2].map((position) => ({ ...base, kind: 'scenario' as const, rubric, position })),
    ...[1, 2, 3, 4, 5].map((position) => ({ ...base, kind: 'voice' as const, rubric, position })),
  ]);

  id = take(
    await pipeline.apply({
      user: rahim,
      jobSlug: 'mio',
      form: { ...FORM, preferredLocale: 'en' },
      cv: { bytes: pdf([CV_LINES]), fileName: 'cv.pdf' },
      now,
    }),
  ).applicationId;
  for (const event of ['start_screening', 'screen_advance'] as const)
    take(await pipeline.transition({ applicationId: id, event, actor: SYSTEM }));
}

type Queued = { data: DomainEvent; start_after: Date };
async function queued(type: string, handler = 'evaluation.assessment'): Promise<Queued[]> {
  const r = await t.db.execute(
    sql`SELECT data, start_after FROM pgboss.job
        WHERE name = ${handler} AND data->>'type' = ${type} ORDER BY start_after`,
  );
  return r.rows.map((x) => ({
    data: x.data as DomainEvent,
    start_after: new Date(x.start_after as string),
  }));
}
async function deliver(type: string, match: (payload: Record<string, unknown>) => boolean = () => true) {
  const found = (await queued(type)).filter((j) => match(j.data.payload as Record<string, unknown>));
  expect(found.length).toBeGreaterThan(0);
  for (const j of found) await rt!.deliver('evaluation.assessment', j.data);
}
/** Runs the invitation event, which schedules the reminder and the window close. */
const invite = () => deliver('ApplicationTransitioned', (p) => p.to === 'assessment_invited');

const status = async () => (await pipeline.getApplicationForUser(rahim.id, id))!.status;
const submissions = async () => (await queued('AssessmentSubmitted', 'test.sink')).map((j) => j.data.payload);
const attempts = () => t.db.select().from(assessmentAttempts).orderBy(assessmentAttempts.stage);
const results = () => t.db.select().from(assessmentResults).where(eq(assessmentResults.applicationId, id));
const reminders = async () =>
  (await t.db.execute(sql`SELECT 1 FROM notify.emails WHERE template = 'assessment_reminder'`)).rows.length;
const start = async (stage: Stage): Promise<StageView> => take(await assessment.start(rahim, id, stage));
const submit = async (stage: Stage) => take(await assessment.submit(rahim, id, stage));

describe('assessment attempts', () => {
  it('opens a five-day window and schedules the reminder and the close', async () => {
    await setup();
    await invite();
    expect((await queued('AssessmentReminderDue')).map((j) => j.start_after)).toEqual([
      at(CLOSES, -24 * 60 * MIN),
    ]);
    expect((await queued('AssessmentWindowClosed')).map((j) => j.start_after)).toEqual([CLOSES]);
    expect(take(await assessment.overview(rahim, id))).toEqual({
      closesAt: CLOSES,
      stages: [
        { stage: 1, state: 'ready' },
        { stage: 2, state: 'locked' },
        { stage: 3, state: 'locked' },
      ],
    });
  });

  it('draws 15 questions, starts the timer and moves the application on', async () => {
    await setup();
    const view = await start(1);
    expect(view.questions).toHaveLength(15);
    expect(new Set(view.questions.map((q) => q.id)).size).toBe(15);
    expect(view.deadlineAt).toEqual(at(INVITED, 20 * MIN));
    expect(await status()).toBe('assessment_in_progress');
    expect((await queued('StageDeadlinePassed')).map((j) => j.start_after)).toEqual([view.deadlineAt]);
    expect(take(await assessment.overview(rahim, id)).stages[0]).toEqual({
      stage: 1,
      state: 'in_progress',
      deadlineAt: view.deadlineAt,
    });
  });

  it('refuses stage 2 before stage 1 is submitted', async () => {
    await setup();
    expect(code(await assessment.start(rahim, id, 2))).toBe('conflict');
    await start(1);
    expect(code(await assessment.start(rahim, id, 2))).toBe('conflict');
    await submit(1);
    expect((await start(2)).questions).toHaveLength(2);
  });

  it('two concurrent starts give one attempt with the same questions', async () => {
    await setup();
    const [a, b] = await Promise.all([start(1), start(1)]);
    expect(a.questions).toEqual(b.questions);
    const rows = await attempts();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.questionIds).toEqual(a.questions.map((q) => q.id));
    expect(await queued('StageDeadlinePassed')).toHaveLength(1);
  });

  it('keeps saved answers across a reload', async () => {
    await setup();
    const { questions: drawn } = await start(1);
    const [q1, q2] = drawn.map((q) => q.id) as [string, string];
    take(await assessment.save(rahim, id, 1, { answers: [{ questionId: q1, choice: 0 }] }));
    take(
      await assessment.save(rahim, id, 1, {
        answers: [
          { questionId: q1, choice: 3 },
          { questionId: q2, choice: 1 },
        ],
        integrity: { pastes: 2, tabSwitches: 1 },
      }),
    );
    take(await assessment.save(rahim, id, 1, { integrity: { pastes: 1 } }));
    const view = take(await assessment.get(rahim, id, 1));
    expect(view.answers).toHaveLength(2);
    expect(view.answers).toEqual(
      expect.arrayContaining([
        { questionId: q1, choice: 3 },
        { questionId: q2, choice: 1 },
      ]),
    );
    // Counters are running totals: a lower later value never erases a flag.
    expect((await attempts())[0]!.integrity).toEqual({ pastes: 2, tabSwitches: 1 });

    await submit(1);
    await start(2);
    const scenario = take(await assessment.get(rahim, id, 2)).questions[0]!.id;
    take(await assessment.save(rahim, id, 2, { answers: [{ questionId: scenario, text: 'আমি শুনি' }] }));
    expect(take(await assessment.get(rahim, id, 2)).answers).toEqual([
      { questionId: scenario, text: 'আমি শুনি' },
    ]);
  });

  it('rejects answers that do not fit the stage', async () => {
    await setup();
    const question = (await start(1)).questions[0]!.id;
    const save = (a: { questionId: string; choice?: number; text?: string }) =>
      assessment.save(rahim, id, 1, { answers: [a] }).then(code);
    expect(await save({ questionId: admin.id, choice: 1 })).toBe('validation_failed');
    expect(await save({ questionId: question, choice: 4 })).toBe('validation_failed');
    expect(await save({ questionId: question, choice: 1.5 })).toBe('validation_failed');
    expect(await save({ questionId: question, text: 'b' })).toBe('validation_failed');
    expect(code(await assessment.save(rahim, id, 1, { integrity: { pastes: -1 } }))).toBe(
      'validation_failed',
    );
    expect(take(await assessment.get(rahim, id, 1)).answers).toEqual([]);
  });

  it('refuses a written answer over 300 words and keeps one of exactly 300', async () => {
    await setup();
    await start(1);
    await submit(1);
    const scenario = (await start(2)).questions[0]!.id;
    const words = (n: number) => Array.from({ length: n }, (_, i) => `শব্দ${i}`).join(' ');
    const save = (text: string) =>
      assessment.save(rahim, id, 2, { answers: [{ questionId: scenario, text }] }).then(code);
    expect(await save(words(301))).toBe('validation_failed');
    expect(await save(words(300))).toBe('ok');
  });

  it('marks stage 1 against the stored draw', async () => {
    await setup();
    const { questions: drawn } = await start(1);
    const answers = drawn.slice(0, 12).map((q) => ({ questionId: q.id, choice: 1 }));
    take(await assessment.save(rahim, id, 1, { answers }));
    expect(await submit(1)).toEqual({ next: 2 });
    expect((await attempts())[0]).toMatchObject({ status: 'submitted', score: 80 });
  });

  it('refuses a save at the deadline, and the timer submits what was saved', async () => {
    await setup();
    const { questions: drawn, deadlineAt } = await start(1);
    const answers = [{ questionId: drawn[0]!.id, choice: 1 }];
    take(await assessment.save(rahim, id, 1, { answers }));

    now = deadlineAt;
    const late = [{ questionId: drawn[1]!.id, choice: 1 }];
    expect(code(await assessment.save(rahim, id, 1, { answers: late }))).toBe('conflict');
    await deliver('StageDeadlinePassed');
    expect((await attempts())[0]).toMatchObject({ status: 'submitted', score: 7, submittedAt: deadlineAt });
    expect(take(await assessment.get(rahim, id, 1)).answers).toEqual(answers);
    expect(await submissions()).toEqual([]);
  });

  it('a timer that arrives long before its time does nothing', async () => {
    await setup();
    await invite();
    await start(1);
    await deliver('StageDeadlinePassed');
    await deliver('AssessmentWindowClosed');
    await deliver('AssessmentReminderDue');
    expect((await attempts())[0]!.status).toBe('in_progress');
    expect(await status()).toBe('assessment_in_progress');
    expect(await reminders()).toBe(0);
  });

  it('runs all three stages to one submission, even when submitted twice at once', async () => {
    await setup();
    for (const stage of [1, 2] as const) {
      await start(stage);
      await submit(stage);
    }
    const voice = await start(3);
    expect(voice.questions).toHaveLength(5);
    // Voice answers arrive as audio, not through save.
    const typed = [{ questionId: voice.questions[0]!.id, text: 'typed' }];
    expect(code(await assessment.save(rahim, id, 3, { answers: typed }))).toBe('validation_failed');
    expect((await queued('StageDeadlinePassed')).at(-1)!.start_after).toEqual(at(voice.deadlineAt, 5 * MIN));

    const both = await Promise.all([submit(3), submit(3)]);
    expect(both).toEqual([{ next: null }, { next: null }]);
    expect(await submissions()).toEqual([{ applicationId: id, incomplete: false }]);
    expect(await status()).toBe('assessment_scoring');
    expect(await results()).toEqual([]);
    expect(await verifyChain(t.db)).toMatchObject({ intact: true });
    const stages = [1, 2, 3].map((stage) => ({ actor: 'candidate', by: rahim.id, data: { stage } }));
    expect(await audited(t.db, 'assessment.stage_started', id)).toEqual(stages);
    expect(await audited(t.db, 'assessment.stage_submitted', id)).toMatchObject(stages);
    expect(await audited(t.db, 'assessment.submitted', id)).toEqual([
      { actor: 'candidate', by: rahim.id, data: { incomplete: false } },
    ]);
  });

  it('stage 3 left open is submitted only after the five-minute grace', async () => {
    await setup();
    for (const stage of [1, 2] as const) {
      await start(stage);
      await submit(stage);
    }
    const { deadlineAt } = await start(3);
    const third = (p: Record<string, unknown>) => p.stage === 3;

    now = at(deadlineAt, 5 * MIN - 61_000);
    await deliver('StageDeadlinePassed', third);
    expect(await status()).toBe('assessment_in_progress');

    now = at(deadlineAt, 5 * MIN);
    // The early delivery used up that event, so replay it as a new one.
    const event = (await queued('StageDeadlinePassed')).at(-1)!.data;
    await rt!.deliver('evaluation.assessment', { ...event, id: crypto.randomUUID() });
    expect(await status()).toBe('assessment_scoring');
    expect(await submissions()).toEqual([{ applicationId: id, incomplete: false }]);
  });

  it('never sends a view with an answer key or a rubric', async () => {
    await setup();
    const views: unknown[] = [];
    for (const stage of [1, 2, 3] as const) {
      views.push(await start(stage), take(await assessment.get(rahim, id, stage)));
      await submit(stage);
    }
    const keys = new Set<string>();
    JSON.stringify(views, (k, v) => (keys.add(k), v));
    expect([...keys].filter((k) => !/^\d*$/.test(k)).sort()).toEqual(
      [
        'answers',
        'deadlineAt',
        'id',
        'optionsBn',
        'optionsEn',
        'questions',
        'stage',
        'status',
        'textBn',
        'textEn',
      ].sort(),
    );
  });

  it('another candidate gets not_found from all five methods, as does a made-up id', async () => {
    await setup();
    await start(1);
    for (const [user, application] of [
      [stranger, id],
      [rahim, 'not-a-uuid'],
    ] as const) {
      const all = [
        await assessment.overview(user, application),
        await assessment.start(user, application, 1),
        await assessment.get(user, application, 1),
        await assessment.save(user, application, 1, {}),
        await assessment.submit(user, application, 1),
      ];
      expect(all.map(code)).toEqual(Array(5).fill('not_found'));
    }
  });

  it('after the window nothing starts, and an untouched application lapses', async () => {
    await setup();
    await invite();
    now = CLOSES;
    expect(code(await assessment.start(rahim, id, 1))).toBe('conflict');
    expect(take(await assessment.overview(rahim, id)).stages[0]!.state).toBe('locked');
    await deliver('AssessmentWindowClosed');
    expect(await status()).toBe('lapsed');
    expect(await submissions()).toEqual([]);
  });

  it('window closing mid-assessment submits what exists and flags it incomplete (D1)', async () => {
    await setup();
    await invite();
    await start(1);
    await submit(1);
    now = at(CLOSES, -10 * MIN);
    const view = await start(2);
    // A stage never runs past the window.
    expect(view.deadlineAt).toEqual(CLOSES);
    const answers = [{ questionId: view.questions[0]!.id, text: 'half done' }];
    take(await assessment.save(rahim, id, 2, { answers }));

    now = CLOSES;
    await deliver('AssessmentWindowClosed');
    expect((await attempts()).map((a) => a.status)).toEqual(['submitted', 'submitted']);
    expect(await status()).toBe('assessment_scoring');
    expect(await results()).toMatchObject([{ reviewReason: 'incomplete', band: null }]);
    expect(await submissions()).toEqual([{ applicationId: id, incomplete: true }]);
    // The stage timer arriving afterwards changes nothing.
    await deliver('StageDeadlinePassed', (p) => p.stage === 2);
    expect(await submissions()).toHaveLength(1);
  });

  it('a voice stage cut short by the window keeps its grace and is flagged incomplete', async () => {
    await setup();
    await invite();
    for (const stage of [1, 2] as const) {
      await start(stage);
      await submit(stage);
    }
    now = at(CLOSES, -MIN);
    await start(3);

    now = CLOSES;
    await deliver('AssessmentWindowClosed');
    expect(await status()).toBe('assessment_in_progress');

    now = at(CLOSES, 5 * MIN);
    await deliver('StageDeadlinePassed', (p) => p.stage === 3);
    expect(await status()).toBe('assessment_scoring');
    expect(await results()).toMatchObject([{ reviewReason: 'incomplete' }]);
    expect(await submissions()).toEqual([{ applicationId: id, incomplete: true }]);
  });

  it('a voice stage cut short by the window is incomplete however it is closed', async () => {
    for (const closer of ['candidate', 'window'] as const) {
      await setup();
      await invite();
      for (const stage of [1, 2] as const) {
        await start(stage);
        await submit(stage);
      }
      now = at(CLOSES, -MIN);
      await start(3);
      now = at(CLOSES, 2 * MIN);
      if (closer === 'candidate') await submit(3);
      else {
        // The stage timer was lost: the window close alone must finish it once the grace is over.
        now = at(CLOSES, 5 * MIN);
        await deliver('AssessmentWindowClosed');
      }
      expect(await status()).toBe('assessment_scoring');
      expect(await submissions()).toEqual([{ applicationId: id, incomplete: true }]);
    }
  });

  it('sends one reminder', async () => {
    await setup();
    await invite();
    now = at(CLOSES, -24 * 60 * MIN);
    const event = (await queued('AssessmentReminderDue'))[0]!.data;
    await rt!.deliver('evaluation.assessment', event);
    await rt!.deliver('evaluation.assessment', { ...event, id: crypto.randomUUID() });
    expect(await reminders()).toBe(1);
  });

  it('sends no reminder once the assessment is submitted', async () => {
    await setup();
    await invite();
    for (const stage of [1, 2, 3] as const) {
      await start(stage);
      await submit(stage);
    }
    now = at(CLOSES, -24 * 60 * MIN);
    await deliver('AssessmentReminderDue');
    expect(await reminders()).toBe(0);
  });

  it('a withdrawn candidate cannot save or submit', async () => {
    await setup();
    await start(1);
    take(
      await pipeline.transition({
        applicationId: id,
        event: 'withdraw',
        actor: { type: 'candidate', id: rahim.id },
      }),
    );
    expect(code(await assessment.save(rahim, id, 1, {}))).toBe('conflict');
    expect(code(await assessment.submit(rahim, id, 1))).toBe('conflict');
  });
});

describe('voice answers (Task 5)', () => {
  const webm = (n = 100) => Uint8Array.from({ length: n }, (_, i) => [0x1a, 0x45, 0xdf, 0xa3][i] ?? 0);
  const ogg = () => new TextEncoder().encode('OggS\0\u0002 voice');
  const mp4 = () => new TextEncoder().encode('\0\0\0 ftypisom voice');
  const fileCount = async () =>
    (await t.db.execute(sql`SELECT 1 FROM storage.files WHERE mime LIKE 'audio/%'`)).rows.length;
  const say = (text: string, durationSec = 30) => {
    sttScript = async () =>
      ({
        ok: true,
        value: { text, language: 'en', durationSec, aiCallId: 'x', provider: 'p', model: 'm' },
      }) as never;
  };

  async function voice() {
    await setup();
    for (const stage of [1, 2] as const) {
      await start(stage);
      await submit(stage);
    }
    return start(3);
  }
  const put = (qid: string, bytes: Uint8Array, user: { id: string } = rahim) =>
    assessment.putAudio(user, id, qid, { bytes });

  it('accepts webm, ogg and mp4 by signature and publishes AudioUploaded', async () => {
    const { questions: qs } = await voice();
    for (const [i, bytes] of [webm(), ogg(), mp4()].entries())
      expect(take(await put(qs[i]!.id, bytes))).toEqual({ status: 'received' });
    expect(await queued('AudioUploaded', 'evaluation.transcribe')).toHaveLength(3);
    expect(await audited(t.db, 'assessment.audio_received', id)).toEqual(
      qs.slice(0, 3).map((q) => ({
        actor: 'candidate',
        by: rahim.id,
        data: { questionId: q.id, late: false },
      })),
    );
  });

  it('refuses a PDF renamed .webm, 5,242,881 bytes, an unknown question and another candidate', async () => {
    const { questions: qs } = await voice();
    const q = qs[0]!.id;
    expect(code(await put(q, pdf([CV_LINES])))).toBe('validation_failed');
    expect(code(await put(q, webm(5_242_881)))).toBe('validation_failed');
    expect(code(await put(admin.id, webm()))).toBe('not_found');
    expect(code(await put(q, webm(), stranger))).toBe('not_found');
    expect(await fileCount()).toBe(0);
  });

  it('a second upload before submit replaces the answer and deletes the old file', async () => {
    const { questions: qs } = await voice();
    const q = qs[0]!.id;
    await put(q, webm());
    const [first] = await t.db.select().from(responses);
    await put(q, webm(200));
    const rows = await t.db.select().from(responses);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.audioFileId).not.toBe(first!.audioFileId);
    expect(await fileCount()).toBe(1);
  });

  it('D2: accepts and flags an upload 299 s after the deadline, refuses 300 s', async () => {
    const { questions: qs, deadlineAt } = await voice();
    now = at(deadlineAt, 299_000);
    take(await put(qs[0]!.id, webm()));
    expect((await attempts())[2]!.integrity).toMatchObject({ lateUploads: 1 });
    now = at(deadlineAt, 300_000);
    expect(code(await put(qs[1]!.id, webm()))).toBe('conflict');
  });

  it('transcribes, marks a short transcript no_speech and defers when the quota is used up', async () => {
    const { questions: qs } = await voice();
    await put(qs[0]!.id, webm());
    await put(qs[1]!.id, webm());
    const [a, b] = await queued('AudioUploaded', 'evaluation.transcribe');
    const deliverTo = (e: Queued) => rt!.deliver('evaluation.transcribe', e.data);

    say('I listen to the patient first');
    await deliverTo(a!);
    say('um');
    await deliverTo(b!);
    const byQuestion = Object.fromEntries(
      (await t.db.select().from(responses)).map((r) => [r.questionId, r.status]),
    );
    expect(Object.values(byQuestion).sort()).toEqual(['no_speech', 'transcribed']);

    await put(qs[2]!.id, webm());
    const [, , c] = await queued('AudioUploaded', 'evaluation.transcribe');
    const retryAt = new Date('2026-12-02T00:00:00Z');
    sttScript = async () =>
      ({ ok: false, error: new DomainError('quota_deferred', 'used up', { retryAt }) }) as never;
    await deliverTo(c!);
    const row = (await t.db.select().from(responses).where(eq(responses.questionId, qs[2]!.id)))[0]!;
    expect(row.status).toBe('received');
    expect(
      (await queued('AudioTranscriptionDeferred', 'evaluation.transcribe')).map((j) => j.start_after),
    ).toEqual([retryAt]);
  });
});

const staff = (role: string, over: Partial<SessionUser> = {}): SessionUser =>
  ({
    id: admin.id,
    sessionId: 's',
    email: 'hr@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
    ...over,
  }) as SessionUser;
const request = (note = 'I cannot use a microphone') => evaluationApi.accommodations.request(rahim, id, note);

describe('written accommodation (ASM-06, D3)', () => {
  const toStage3 = async () => {
    for (const stage of [1, 2] as const) {
      await start(stage);
      await submit(stage);
    }
    return start(3);
  };
  const typed = (q: string) =>
    assessment.save(rahim, id, 3, { answers: [{ questionId: q, text: 'My answer' }] });

  it('approved: stage 3 takes typed answers, stored as the transcript the voice rubric scores', async () => {
    await setup();
    const voice = await toStage3();
    const q = voice.questions[0]!.id;
    expect(code(await typed(q))).toBe('validation_failed');
    const r = take(await request());
    expect(take(await request()).id).toBe(r.id);
    expect(code(await typed(q))).toBe('validation_failed');
    take(
      await evaluationApi.accommodations.decide(staff('hr_admin'), r.id, {
        approve: true,
        reason: 'Documented need',
      }),
    );
    take(await typed(q));
    const rows = await t.db.execute(sql`SELECT answer_text, transcript, status FROM evaluation.responses`);
    expect(rows.rows).toEqual([{ answer_text: 'My answer', transcript: 'My answer', status: 'transcribed' }]);
    // Asked twice, recorded once; neither entry holds the note or the reason.
    expect(await audited(t.db, 'accommodation.requested', id)).toEqual([
      { actor: 'candidate', by: rahim.id, data: { accommodationId: r.id } },
    ]);
    expect(await audited(t.db, 'accommodation.decided', id)).toEqual([
      {
        actor: 'human',
        by: staff('hr_admin').id,
        data: { accommodationId: r.id, status: 'approved', extendedUntil: expect.any(String) },
      },
    ]);
  });

  it('rejected: voice only', async () => {
    await setup();
    const voice = await toStage3();
    const r = take(await request());
    take(
      await evaluationApi.accommodations.decide(staff('hr_recruiter'), r.id, {
        approve: false,
        reason: 'No grounds given',
      }),
    );
    expect(code(await typed(voice.questions[0]!.id))).toBe('validation_failed');
    expect(
      code(
        await evaluationApi.accommodations.decide(staff('hr_recruiter'), r.id, {
          approve: true,
          reason: 'Changed my mind',
        }),
      ),
    ).toBe('conflict');
  });

  it('a pending request blocks the lapse; the decision extends the window by 48 hours', async () => {
    await setup();
    await invite();
    take(await request());
    now = CLOSES;
    await deliver('AssessmentWindowClosed');
    expect(await status()).toBe('assessment_invited');

    const [row] = (await t.db.execute(sql`SELECT id FROM evaluation.accommodations`)).rows;
    const decided = take(
      await evaluationApi.accommodations.decide(staff('hr_recruiter'), row!.id as string, {
        approve: true,
        reason: 'Documented need',
      }),
    );
    expect(decided.extendedUntil).toEqual(at(CLOSES, 48 * 60 * MIN));
    expect(take(await assessment.overview(rahim, id)).closesAt).toEqual(decided.extendedUntil);
    expect((await queued('AssessmentWindowClosed')).at(-1)!.start_after).toEqual(decided.extendedUntil);

    now = decided.extendedUntil;
    await deliver('AssessmentWindowClosed', () => true);
    expect(await status()).toBe('lapsed');
  });

  it('refuses a short reason, a panel member and a missing second factor', async () => {
    await setup();
    const r = take(await request());
    const call = (who: SessionUser, reason = 'A clear reason') =>
      evaluationApi.accommodations.decide(who, r.id, { approve: true, reason }).then(code);
    expect(await call(staff('hr_recruiter'), 'too short')).toBe('validation_failed');
    expect(await call(staff('panel_member'))).toBe('forbidden');
    expect(await call(staff('hr_recruiter', { mfaVerified: false }))).toBe('forbidden');
    expect(await call(staff('hr_recruiter'))).toBe('ok');
    expect(code(await evaluationApi.accommodations.listPending(staff('panel_member')))).toBe('forbidden');
  });

  it('another candidate cannot request or read one', async () => {
    await setup();
    expect(code(await evaluationApi.accommodations.request(stranger, id, 'x'))).toBe('not_found');
    expect(code(await evaluationApi.accommodations.statusFor(stranger, id))).toBe('not_found');
  });

  it('the blind assessment review has answers, scores and flags and no identity', async () => {
    await setup();
    await start(1);
    await submit(1);
    const scenario = (await start(2)).questions[0]!.id;
    take(
      await assessment.save(rahim, id, 2, {
        answers: [{ questionId: scenario, text: `I am ${FORM.fullName} from ${FORM.university}` }],
        integrity: { pastes: 3 },
      }),
    );
    await submit(2);
    await start(3);
    take(await assessment.save(rahim, id, 3, { answers: [] }));
    await submit(3);
    take(await pipeline.transition({ applicationId: id, event: 'assessment_to_review', actor: SYSTEM }));
    const queue = assessmentQueue({
      db: t.db,
      jobs,
      assessment: reader,
      summaries: createAssessmentSummaries(t.db),
    });
    const review = take(await queue.getBlindReview(staff('hr_recruiter'), id));
    const json = JSON.stringify(review);
    expect(review.stages[1]!.integrity.pastes).toBe(3);
    expect(json).toContain('I am');
    for (const secret of [FORM.fullName, FORM.university, FORM.district]) expect(json).not.toContain(secret);
    expect(json).not.toMatch(/gender/i);
    expect(code(await queue.getBlindReview(staff('panel_member'), id))).toBe('forbidden');

    const sq = staffQueue({
      db: t.db,
      clock,
      audit,
      publisher: rt!.publisher,
      notify: createNotify({ db: t.db, publisher: rt!.publisher, email: createFakeEmailPort(), clock }),
      jobs,
      screening: createScreeningReader(t.db),
      summaries: createScreeningSummaries(t.db),
      assessment: reader,
      emailOf: async () => rahim.email,
      appUrl: 'http://niyog.test',
    });
    take(
      await sq.decideReview(staff('hr_recruiter'), {
        applicationId: id,
        outcome: 'advance',
        reason: 'Strong answers overall',
        expectedVersion: review.version,
      }),
    );
    expect(await status()).toBe('viva_invited');
    const decision = await t.db.execute(
      sql`SELECT stage, outcome FROM pipeline.decisions WHERE stage = 'assessment'`,
    );
    expect(decision.rows).toEqual([{ stage: 'assessment', outcome: 'advance' }]);
  });
});
