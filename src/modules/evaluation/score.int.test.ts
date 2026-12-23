import { createPauses } from '@/modules/trust';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createJobs, TEMPLATE_DEFAULTS } from '@/modules/jobs';
import { questions } from '@/modules/jobs/infrastructure/schema';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { createFakeTransport, createGateway, fakeScript, type AiConfig, type Purpose } from '@/shared/ai';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, makeEvent, type JobsRuntime } from '@/shared/jobs';
import { withTx } from '@/shared/db/client';
import { fixedClock, type Result } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { buildAiConfig } from '../../../ai.config';
import { FORM } from '../../../tests/helpers/cv';
import { CV_LINES, pdf } from '../../../tests/helpers/cv-fixtures';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { eventually } from '../../../tests/helpers/eventually';
import { assessmentAttempts, assessmentResults, responses } from './assessment/infrastructure/schema';
import { createEvaluation, type Assessment } from './index';

let t: TestDb;
let rt: JobsRuntime | undefined;
let pipeline: Pipeline;
let assessment: Assessment;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
afterEach(async () => {
  await rt?.stop();
  rt = undefined;
});

type Options = {
  /** Reply for written.score / voice.score; defaults to the fake script. */
  script?: (purpose: Purpose, input: string) => string;
  /** Runs while a scoring call is in flight. */
  during?: () => Promise<unknown>;
  shadow?: boolean;
};

const take = <T>(r: Result<T>): T => {
  if (!r.ok) throw r.error;
  return r.value;
};

async function setup(o: Options = {}) {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE jobs.questions, jobs.job_config_versions, jobs.job_postings, jobs.positions,
     pipeline.decisions, pipeline.applications, pipeline.candidates, storage.files, notify.emails,
     evaluation.screenings, evaluation.assessment_attempts, evaluation.assessment_results,
     ai.ai_calls, ai.quota_usage CASCADE`,
  );
  await c.query('DELETE FROM pgboss.job');
  await c.end();

  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl, pollingIntervalSeconds: 0.5 });
  const audit = createAuditWriter(clock);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  const jobs = createJobs({ db: t.db, clock, audit, publisher: rt.publisher });
  const files = createFileStore(t.db);
  pipeline = createPipeline({ db: t.db, clock, audit, publisher: rt.publisher, notify, jobs, files });
  const base = buildAiConfig({ dataClass: 'synthetic', appEnv: 'test', keys: { GROQ_API_KEY: 'k' } });
  const aiConfig: AiConfig = {
    ...base,
    routes: Object.fromEntries(Object.keys(base.routes).map((k) => [k, ['groq-gpt-oss-120b']])) as Record<
      Purpose,
      string[]
    >,
    shadow: o.shadow ? { 'written.score': true, 'voice.score': true } : {},
  };
  const sent: string[] = [];
  const fake = createFakeTransport((purpose, input) => {
    if (purpose === 'written.score' || purpose === 'voice.score') sent.push(input);
    return (o.script ?? fakeScript)(purpose, input);
  });
  const llm = createGateway({
    db: t.db,
    config: aiConfig,
    clock: fixedClock('2035-01-01T10:00:00.000Z'),
    transport: {
      async chat(p, m, opts) {
        if (opts.purpose !== 'screening.fit') await o.during?.();
        return fake.chat(p, m, opts);
      },
    },
  });
  const evaluation = createEvaluation({
    pauses: createPauses({ db: t.db, clock, audit }),
    stt: {
      transcribe: async () => {
        throw new Error('stt is not used in this test');
      },
    },
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    notify,
    jobs,
    pipeline,
    files,
    llm,
    aiConfig,
    emailOf: async () => rahim.email,
    appUrl: 'http://niyog.test',
  });
  assessment = evaluation.assessment;
  evaluation.register(rt, { retryLimit: 1, retryDelay: 1, retryBackoff: false });
  await rt.start({ worker: true });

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
  const q = { jobPostingId: job.id, textBn: 'প্রশ্ন', textEn: 'Which one is correct?' };
  await t.db.insert(questions).values([
    ...Array.from({ length: 45 }, (_, i) => ({
      ...q,
      kind: 'mcq' as const,
      topic: `t${i % 5}`,
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['a', 'b', 'c', 'd'],
      correct: 1,
    })),
    ...[1, 2].map((position) => ({ ...q, kind: 'scenario' as const, rubric, position })),
    ...[1, 2, 3, 4, 5].map((position) => ({ ...q, kind: 'voice' as const, rubric, position })),
  ]);
  return { sent, jobId: job.id };
}

const status = async (id: string) => (await pipeline.getApplicationForUser(rahim.id, id))!.status;
const becomes = (id: string, s: string) => eventually(async () => expect(await status(id)).toBe(s), 20_000);
const templates = async () =>
  (await t.db.execute(sql`SELECT template FROM notify.emails ORDER BY created_at`)).rows
    .map((x) => x.template)
    .filter((x) => x !== 'application_received' && x !== 'screening_advance');
const decisions = async () =>
  (await t.db.execute(sql`SELECT stage, outcome, ai_band FROM pipeline.decisions WHERE stage = 'assessment'`))
    .rows;
const result = async (id: string) =>
  (await t.db.select().from(assessmentResults).where(eq(assessmentResults.applicationId, id)))[0];

type Run = {
  /** MCQ choice for every question: 1 is right. */
  choice?: number;
  written?: string;
  voice?: string;
  /** Runs just before stage 3 is submitted. */
  beforeSubmit?: (id: string) => Promise<unknown>;
};

/** Applies, passes screening (fake AI), and submits all three stages. */
async function runAssessment(r: Run = {}): Promise<string> {
  const applied = take(
    await pipeline.apply({
      user: rahim,
      jobSlug: 'mio',
      form: { ...FORM, preferredLocale: 'en' },
      cv: { bytes: pdf([CV_LINES]), fileName: 'cv.pdf' },
      now: clock.now(),
    }),
  );
  const id = applied.applicationId;
  await becomes(id, 'assessment_invited');
  const s1 = take(await assessment.start(rahim, id, 1));
  take(
    await assessment.save(rahim, id, 1, {
      answers: s1.questions.map((q) => ({ questionId: q.id, choice: r.choice ?? 1 })),
    }),
  );
  take(await assessment.submit(rahim, id, 1));
  const s2 = take(await assessment.start(rahim, id, 2));
  take(
    await assessment.save(rahim, id, 2, {
      answers: s2.questions.map((q) => ({
        questionId: q.id,
        text: r.written ?? 'I would call the client back',
      })),
      integrity: { pastes: 3, tabSwitches: 2 },
    }),
  );
  take(await assessment.submit(rahim, id, 2));
  const s3 = take(await assessment.start(rahim, id, 3));
  const [a3] = await t.db
    .execute(sql`SELECT id FROM evaluation.assessment_attempts WHERE stage = 3`)
    .then((x) => x.rows);
  await t.db.insert(responses).values(
    s3.questions.map((q) => ({
      attemptId: a3!.id as string,
      questionId: q.id,
      transcript: r.voice ?? 'I would explain the offer and follow up',
      status: 'transcribed' as const,
    })),
  );
  await r.beforeSubmit?.(id);
  take(await assessment.submit(rahim, id, 3));
  return id;
}

describe('assessment scoring', () => {
  it('known answers score 100 and advance when shadow is off', async () => {
    await setup();
    const id = await runAssessment();
    await becomes(id, 'viva_invited');
    expect(await result(id)).toMatchObject({ combined: 100, aiBand: 'advance', band: 'advance' });
    expect(await templates()).toEqual(['assessment_advance']);
    expect(await decisions()).toEqual([{ stage: 'assessment', outcome: 'advance', ai_band: 'advance' }]);
  });

  it('TRU-04: every AI score keeps its model, provider, prompt version and the hash of what was sent', async () => {
    const { sent } = await setup();
    const id = await runAssessment();
    await becomes(id, 'viva_invited');
    const rows = await t.db.select().from(assessmentAttempts).where(eq(assessmentAttempts.applicationId, id));
    const metaOf = (stage: number) => rows.find((r) => r.stage === stage)!.scoreMeta;
    expect(sent).toHaveLength(2);
    for (const [i, stage] of [2, 3].entries())
      expect(metaOf(stage)).toMatchObject({
        provider: 'groq-gpt-oss-120b',
        model: 'openai/gpt-oss-120b',
        promptVersion: '1',
        inputHash: createHash('sha256').update(sent[i]!).digest('hex'),
      });
    expect(metaOf(1)).toBeNull(); // multiple choice is marked by code, not by a model
    expect(await audited(t.db, 'assessment.scored', id)).toMatchObject([
      { actor: 'ai', by: null, data: { band: 'advance', combined: 100, reviewReason: null } },
    ]);
  });

  it('a second scoring event arriving mid-score does not make either job fail', async () => {
    let id = '';
    let sent = false;
    await setup({
      // While the first job waits on the model, a second event runs to the end and advances the application.
      during: async () => {
        if (sent) return;
        sent = true;
        await rt!.deliver(
          'evaluation.score-assessment',
          makeEvent('AudioTranscribed', { type: 'system', id: null }, { applicationId: id }, clock),
        );
      },
    });
    id = await runAssessment();
    await becomes(id, 'viva_invited');
    await new Promise((r) => setTimeout(r, 3000));
    const retries = await t.db.execute(
      sql`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'evaluation.score-assessment' AND retry_count > 0`,
    );
    expect(retries.rows[0]!.n).toBe(0);
    expect(await decisions()).toHaveLength(1);
    expect(await templates()).toEqual(['assessment_advance']);
  });

  it('a low combined score declines', async () => {
    await setup();
    const id = await runAssessment({ choice: 0, voice: 'FAKE-RATING: 0 nothing relevant' });
    await becomes(id, 'declined');
    expect((await templates())[0]).toBe('assessment_decline');
    // FBK-01: the candidate gets one report and one email about it.
    await eventually(async () => {
      const reports = await t.db.execute(
        sql`SELECT stage, source FROM evaluation.feedback_reports WHERE application_id = ${id}`,
      );
      expect(reports.rows).toEqual([{ stage: 'assessment', source: 'ai' }]);
    }, 20_000);
    expect(await templates()).toEqual(['assessment_decline', 'feedback_ready']);
  });

  it('DEC-07: a pause holds the same decline for a person', async () => {
    const { jobId } = await setup();
    await withTx(t.db, (tx) =>
      createPauses({ db: t.db, clock, audit: createAuditWriter(clock) }).trigger(tx, {
        jobPostingId: jobId,
        stage: 'assessment',
        reason: 'adverse_impact',
        metric: { dimension: 'gender', ratio: 0.5, limit: 0.8 },
      }),
    );
    const id = await runAssessment({ choice: 0, voice: 'FAKE-RATING: 0 nothing relevant' });
    await becomes(id, 'assessment_review');
    expect(await result(id)).toMatchObject({
      aiBand: 'decline',
      band: 'borderline',
      reviewReason: 'decline_paused',
    });
    expect(await decisions()).toEqual([{ stage: 'assessment', outcome: 'borderline', ai_band: null }]);
    expect(await templates()).toEqual(['assessment_review']);
  });

  it('shadow mode sends everything to review, with no AI band on the decision', async () => {
    await setup({ shadow: true });
    const id = await runAssessment();
    await becomes(id, 'assessment_review');
    expect(await result(id)).toMatchObject({
      aiBand: 'advance',
      band: 'borderline',
      reviewReason: 'shadow_mode',
    });
    expect(await decisions()).toEqual([{ stage: 'assessment', outcome: 'borderline', ai_band: null }]);
    expect(await templates()).toEqual(['assessment_review']);
  });

  it('an incomplete assessment goes to review even when the score would decline', async () => {
    await setup();
    const id = await runAssessment({
      choice: 0,
      voice: 'FAKE-RATING: 0 nothing',
      written: 'FAKE-RATING: 0 nothing',
      beforeSubmit: async (appId) =>
        t.db.insert(assessmentResults).values({ applicationId: appId, reviewReason: 'incomplete' }),
    });
    await becomes(id, 'assessment_review');
    expect(await result(id)).toMatchObject({ reviewReason: 'incomplete' });
  });

  it('waits until every recording is transcribed', async () => {
    await setup();
    const id = await runAssessment({
      beforeSubmit: async () => {
        await t.db.execute(
          sql`UPDATE evaluation.responses SET audio_file_id = gen_random_uuid(), status = 'received'`,
        );
      },
    });
    await new Promise((r) => setTimeout(r, 4000));
    expect(await status(id)).toBe('assessment_scoring');
    expect(await result(id)).toBeUndefined();
  });

  it('keeps the name and integrity flags out of the model input', async () => {
    const { sent } = await setup();
    const id = await runAssessment({ written: 'My name is Rahim Uddin and I would call back' });
    await becomes(id, 'viva_invited');
    expect(sent.length).toBeGreaterThan(0);
    for (const input of sent) {
      expect(input).not.toMatch(/Rahim|Uddin/);
      expect(input).not.toMatch(/paste|tabSwitch|integrity/i);
    }
    expect(sent.some((i) => i.includes('[NAME]'))).toBe(true);
  });

  it('unusable model output is dead-lettered to review with ai_unavailable', async () => {
    await setup({ script: (p, i) => (p === 'screening.fit' ? fakeScript(p, i) : '{"answers":[]}') });
    const id = await runAssessment();
    await becomes(id, 'assessment_review');
    expect(await result(id)).toMatchObject({ reviewReason: 'ai_unavailable', band: 'borderline' });
    expect(await templates()).toEqual(['assessment_review']);
  });

  it('a withdrawal during scoring changes nothing and sends no email', async () => {
    let id = '';
    await setup({
      during: () =>
        pipeline.transition({
          applicationId: id,
          event: 'withdraw',
          actor: { type: 'candidate', id: rahim.id },
        }),
    });
    id = await runAssessment();
    await becomes(id, 'withdrawn');
    await new Promise((r) => setTimeout(r, 4000));
    expect(await status(id)).toBe('withdrawn');
    expect(await templates()).toEqual([]);
    expect(await result(id)).toBeUndefined();
  });
});
