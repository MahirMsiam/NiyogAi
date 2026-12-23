import { createPauses } from '@/modules/trust';
import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createJobs, TEMPLATE_DEFAULTS } from '@/modules/jobs';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline, type Pipeline } from '@/modules/pipeline';
import { createFakeTransport, createGateway, type AiConfig, type Purpose } from '@/shared/ai';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { fixedClock } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { buildAiConfig } from '../../../ai.config';
import { FORM } from '../../../tests/helpers/cv';
import { CV_LINES, pdf } from '../../../tests/helpers/cv-fixtures';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { eventually } from '../../../tests/helpers/eventually';
import { createEvaluation, type Evaluation } from './index';

// NOT VERIFIED here: needs Docker. Level 2 declines are not driven end to end yet because the scorer
// (Plan 2 Task 8) is not in this branch; the handler is stage-agnostic and keyed on the transition event.
let t: TestDb;
let rt: JobsRuntime | undefined;
let pipeline: Pipeline;
let evaluation: Evaluation;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const hr = { type: 'human' as const, id: admin.id };
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};
const other = { ...rahim, id: '00000000-0000-4000-8000-0000000000c2' };

const goodReport = (language: string) =>
  JSON.stringify({
    summary: 'Thank you for applying. We cannot go further this time.',
    strengths: ['You are keen.', 'You gave it time.'],
    improvements: [1, 2, 3].map((n) => ({ area: `Area ${n}`, action: `Practise one short example ${n}.` })),
    practiceSuggestions: ['Practise aloud.'],
    language,
  });

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
afterEach(async () => {
  await rt?.stop();
  rt = undefined;
});

async function setup(
  o: { script?: (input: string) => string; during?: () => Promise<unknown>; locale?: 'bn' | 'en' } = {},
) {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE jobs.job_config_versions, jobs.job_postings, jobs.positions, jobs.questions, pipeline.decisions,
     pipeline.applications, pipeline.candidates, storage.files, notify.emails, evaluation.screenings,
     evaluation.feedback_reports, ai.ai_calls, ai.quota_usage CASCADE`,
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
    shadow: {},
  };
  const sent: string[] = [];
  const fake = createFakeTransport((_purpose, input) => {
    sent.push(input);
    return (o.script ?? (() => goodReport(o.locale ?? 'en')))(input);
  });
  const llm = createGateway({
    db: t.db,
    config: aiConfig,
    clock: fixedClock('2035-01-01T10:00:00.000Z'),
    transport: {
      async chat(...args) {
        await o.during?.();
        return fake.chat(...args);
      },
    },
  });
  evaluation = createEvaluation({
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
  evaluation.register(rt, { retryLimit: 1, retryDelay: 1, retryBackoff: false });
  await rt.start({ worker: true });

  const pos = await jobs.createPosition(admin, {
    titleBn: 'পদ',
    titleEn: 'Officer',
    grade: '9',
    accessLevel: 2,
    salaryMin: 1,
    salaryMax: 2,
  });
  if (!pos.ok) throw pos.error;
  const job = await jobs.createJob(admin, {
    positionId: pos.value.id,
    slug: 'mio',
    titleBn: 'পদ',
    titleEn: 'Officer',
    descriptionBn: 'x',
    descriptionEn: 'x',
    location: 'Dhaka',
    vacancies: 1,
    opensAt: new Date('2026-11-01T00:00:00Z'),
    closesAt: new Date('2026-12-31T18:00:00Z'),
  });
  if (!job.ok) throw job.error;
  // Needs 5 years, so every applicant is declined by the rules at Level 1 and the AI is used only for feedback.
  const config = await jobs.setJobConfig(admin, job.value.id, {
    eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 5 },
    screeningRubric: {
      criteria: [
        {
          id: 'k',
          labelBn: 'ক্ষেত্র',
          labelEn: 'Field sales',
          weight: 100,
          descriptors: { 0: 'a', 2: 'b', 4: 'c' },
        },
      ],
    },
    ...TEMPLATE_DEFAULTS,
  });
  if (!config.ok) throw config.error;
  await jobs.publishJob(admin, job.value.id);
  return { sent };
}

async function apply(locale: 'bn' | 'en' = 'en') {
  const r = await pipeline.apply({
    user: rahim,
    jobSlug: 'mio',
    form: { ...FORM, preferredLocale: locale },
    cv: { bytes: pdf([CV_LINES]), fileName: 'cv.pdf' },
    now: clock.now(),
  });
  if (!r.ok) throw r.error;
  return r.value.applicationId;
}

const reports = async () =>
  (await t.db.execute(sql`SELECT stage, source, report FROM evaluation.feedback_reports`)).rows;
const feedbackMails = async () =>
  (await t.db.execute(sql`SELECT template FROM notify.emails WHERE template = 'feedback_ready'`)).rows;
const hasReport = (n: number) => eventually(async () => expect(await reports()).toHaveLength(n), 20_000);

describe('feedback reports', () => {
  it('a Level 1 rules decline ends with exactly one AI report and one email', async () => {
    const { sent } = await setup();
    const id = await apply();
    await hasReport(1);
    expect(await reports()).toMatchObject([{ stage: 'screening', source: 'ai' }]);
    expect(await feedbackMails()).toHaveLength(1);
    // Bands and labels only: no scores, no reasons, no question or answer text.
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!)).toEqual({
      stage: 'screening',
      criteriaResults: [],
      candidateLocale: 'en',
      practiceTopics: [],
    });
    expect((await evaluation.feedback.getForUser(rahim.id, id)).ok).toBe(true);
    expect(await audited(t.db, 'feedback.created', id)).toEqual([
      { actor: 'system', by: null, data: { stage: 'screening', source: 'ai' } },
    ]);
  });

  it('follows the candidate language', async () => {
    await setup({ locale: 'bn' });
    await apply('bn');
    await hasReport(1);
    expect((await reports())[0]!.report).toMatchObject({ language: 'bn' });
  });

  it('two AI failures give a template report with 3 improvements', async () => {
    await setup({ script: () => 'not json' });
    await apply();
    await hasReport(1);
    const [row] = await reports();
    expect(row).toMatchObject({ source: 'template' });
    expect((row!.report as { improvements: unknown[] }).improvements).toHaveLength(3);
  });

  it("another user's request is not_found", async () => {
    await setup();
    const id = await apply();
    await hasReport(1);
    const r = await evaluation.feedback.getForUser(other.id, id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });

  it('a decline overturned while the job runs leaves no report and no email', async () => {
    let id = '';
    await setup({
      during: async () => {
        const r = await pipeline.transition({
          applicationId: id,
          event: 'overturn_screening_decline',
          actor: hr,
          reason: 'Reviewed by HR, eligible after all',
        });
        if (!r.ok) throw r.error;
      },
    });
    id = await apply();
    await eventually(
      async () =>
        expect((await pipeline.getApplicationForUser(rahim.id, id))!.status).toBe('assessment_invited'),
      20_000,
    );
    await new Promise((r) => setTimeout(r, 2_000));
    expect(await reports()).toEqual([]);
    expect(await feedbackMails()).toEqual([]);
  });
});
