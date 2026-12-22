import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createAuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { fixedClock, type Band } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createOversight, createPipeline, type Pipeline } from './index';
import { applications, auditSamples, decisions, reviewRequests } from './infrastructure/schema';

const JOB = '00000000-0000-4000-8000-00000000000b';
const OTHER = '00000000-0000-4000-8000-00000000000c';
const UNKNOWN = '00000000-0000-4000-8000-00000000000d';
const HUMAN = '00000000-0000-4000-8000-0000000000a1';
const clock = fixedClock('2026-12-20T10:00:00.000Z');
const staff = (role: string, mfaVerified = true) =>
  ({ id: HUMAN, sessionId: 's', role, mfaEnrolled: true, mfaVerified }) as SessionUser;
const admin = staff('hr_admin');
const recruiter = staff('hr_recruiter');

const titles = {
  [JOB]: { titleBn: 'পদ', titleEn: 'Officer' },
  [OTHER]: { titleBn: 'অন্য', titleEn: 'Other' },
};
const jobs = {
  getJobTitles: async (ids: string[]) =>
    new Map(ids.filter((id) => id in titles).map((id) => [id, titles[id as keyof typeof titles]])),
};

let t: TestDb;
let rt: JobsRuntime;
let pipeline: Pipeline;
let oversight: ReturnType<typeof createOversight>;

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  await rt.start({ worker: false });
  pipeline = createPipeline({
    db: t.db,
    clock,
    audit: createAuditWriter(clock),
    publisher: rt.publisher,
  } as unknown as Parameters<typeof createPipeline>[0]);
  oversight = createOversight({ db: t.db, jobs });
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE pipeline.review_requests, pipeline.audit_samples, pipeline.decisions, pipeline.applications CASCADE',
  );
  await c.end();
});

async function application(jobId = JOB, status = 'declined') {
  const [a] = await t.db
    .insert(applications)
    .values({
      jobPostingId: jobId,
      jobConfigVersionId: jobId,
      status: status as 'declined',
      educationLevel: 'bachelor',
      subject: 'x',
      passingYear: 2020,
      experienceYears: 1,
      consentVersion: 'v1',
      consentedAt: clock.now(),
      submittedAt: clock.now(),
      statusChangedAt: clock.now(),
    })
    .returning({ id: applications.id });
  return a!.id;
}

type Decision = {
  jobId?: string;
  stage?: 'screening' | 'assessment' | 'viva';
  outcome?: 'advance' | 'decline';
  aiBand?: Band | null;
  isOverride?: boolean;
  at?: string;
};
async function decision(o: Decision = {}) {
  const applicationId = await application(o.jobId);
  const outcome = o.outcome ?? 'decline';
  const [d] = await t.db
    .insert(decisions)
    .values({
      applicationId,
      stage: o.stage ?? 'screening',
      outcome,
      aiBand: o.aiBand === undefined ? (outcome === 'decline' ? 'advance' : 'decline') : o.aiBand,
      actorType: 'human',
      actorId: HUMAN,
      reason: 'Evidence does not support it',
      isOverride: o.isOverride ?? true,
      decidedAt: new Date(o.at ?? '2026-12-10T00:00:00.000Z'),
    })
    .returning({ id: decisions.id });
  return { id: d!.id, applicationId };
}

async function sample(o: Decision & { agree?: boolean } = {}) {
  const d = await decision({ isOverride: false, aiBand: null, ...o });
  await t.db.insert(auditSamples).values({
    decisionId: d.id,
    jobPostingId: o.jobId ?? JOB,
    stage: o.stage ?? 'screening',
    sampleDay: '2026-12-10',
    ...(o.agree !== undefined && { agree: o.agree, reviewedBy: HUMAN, reviewedAt: clock.now() }),
  });
}

async function request(status: 'open' | 'upheld' | 'overturned', jobId = JOB) {
  await t.db.insert(reviewRequests).values({
    applicationId: await application(jobId),
    stage: 'screening',
    message: 'please',
    status,
    requestedAt: clock.now(),
  });
}

const list = async (f: Parameters<typeof oversight.overrides>[1] = {}) => {
  const r = await oversight.overrides(admin, f);
  if (!r.ok) throw r.error;
  return r.value;
};
const ids = async (f: Parameters<typeof oversight.overrides>[1] = {}) =>
  (await list(f)).data.map((x) => x.id);

describe('INT-ANL-02 oversight', () => {
  it('figures equal hand-counted fixtures, for this job only', async () => {
    await sample({ agree: true });
    await sample({ agree: true });
    await sample({ agree: false });
    await sample(); // drawn, not reviewed
    await sample({ stage: 'assessment', agree: false });
    await sample({ jobId: OTHER, agree: true });
    await decision();
    await decision({ stage: 'assessment', outcome: 'advance' });
    await decision({ isOverride: false });
    await decision({ jobId: OTHER });
    await request('open');
    await request('open');
    await request('upheld');
    await request('overturned');
    await request('upheld', OTHER);

    const r = await oversight.stats(recruiter, JOB);
    expect(r.ok && r.value).toEqual({
      agreement: [
        { stage: 'screening', drawn: 4, reviewed: 3, agreed: 2 },
        { stage: 'assessment', drawn: 1, reviewed: 1, agreed: 0 },
      ],
      overrides: 2,
      reviews: { open: 2, upheld: 1, overturned: 1 },
    });
  });

  it('a job with no data gives zeros; a malformed or unknown job gives not_found', async () => {
    const r = await oversight.stats(admin, JOB);
    expect(r.ok && r.value).toEqual({
      agreement: [
        { stage: 'screening', drawn: 0, reviewed: 0, agreed: 0 },
        { stage: 'assessment', drawn: 0, reviewed: 0, agreed: 0 },
      ],
      overrides: 0,
      reviews: { open: 0, upheld: 0, overturned: 0 },
    });
    for (const id of ['nope', UNKNOWN])
      expect(await oversight.stats(admin, id)).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('deciding a borderline case is not an override; deciding against the AI band is', async () => {
    const decide = async (aiBand: Band) => {
      const applicationId = await application(JOB, 'screen_review');
      const r = await pipeline.transition({
        applicationId,
        event: 'review_decline',
        actor: { type: 'human', id: HUMAN },
        reason: 'Evidence does not support it',
        decision: { stage: 'screening', outcome: 'decline', aiBand },
      });
      if (!r.ok) throw r.error;
    };
    await decide('borderline');
    expect(await ids()).toEqual([]);
    await decide('advance');
    expect(await ids()).toHaveLength(1);
  });

  it('has exactly the listed keys', async () => {
    const d = await decision({ stage: 'assessment', outcome: 'decline' });
    const [item] = (await list()).data;
    expect(item).toEqual({
      id: d.id,
      candidateCode: expect.stringMatching(/^C-[0-9A-F]{4}$/),
      jobTitleBn: 'পদ',
      jobTitleEn: 'Officer',
      stage: 'assessment',
      aiBand: 'advance',
      outcome: 'decline',
      reason: 'Evidence does not support it',
      decidedAt: new Date('2026-12-10T00:00:00.000Z'),
    });
    expect(Object.keys(item!).sort()).toEqual(
      [
        'aiBand',
        'candidateCode',
        'decidedAt',
        'id',
        'jobTitleBn',
        'jobTitleEn',
        'outcome',
        'reason',
        'stage',
      ].sort(),
    );
  });

  it('filters by job, stage and outcome, alone and combined', async () => {
    const match = await decision({ stage: 'assessment', outcome: 'advance' });
    const wrongJob = await decision({ jobId: OTHER, stage: 'assessment', outcome: 'advance' });
    const wrongStage = await decision({ stage: 'screening', outcome: 'advance' });
    const wrongOutcome = await decision({ stage: 'assessment', outcome: 'decline' });
    const set = async (f: Parameters<typeof oversight.overrides>[1]) => (await ids(f)).sort();
    const of = (...d: { id: string }[]) => d.map((x) => x.id).sort();

    expect(await set({ jobId: JOB })).toEqual(of(match, wrongStage, wrongOutcome));
    expect(await set({ stage: 'assessment' })).toEqual(of(match, wrongJob, wrongOutcome));
    expect(await set({ outcome: 'advance' })).toEqual(of(match, wrongJob, wrongStage));
    expect(await set({ jobId: JOB, stage: 'assessment', outcome: 'advance' })).toEqual(of(match));
    expect(await set({ jobId: UNKNOWN })).toEqual([]);
  });

  it('pages newest first and returns every row once when rows share a time', async () => {
    const tie = '2026-12-10T00:00:00.000Z';
    const newest = await decision({ at: '2026-12-11T00:00:00.000Z' });
    const tied = [await decision({ at: tie }), await decision({ at: tie }), await decision({ at: tie })];
    const oldest = await decision({ at: '2026-12-09T00:00:00.000Z' });
    const expected = [
      newest.id,
      ...tied
        .map((d) => d.id)
        .sort()
        .reverse(),
      oldest.id,
    ];

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ limit: 2, cursor });
      seen.push(...page.data.map((x) => x.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(expected);
  });

  it('gives 25 a page by default, at most 100', async () => {
    for (let i = 0; i < 101; i++) await decision();
    expect(await ids()).toHaveLength(25);
    expect(await ids({ limit: NaN })).toHaveLength(25);
    expect(await ids({ limit: 500 })).toHaveLength(100);
    expect(await ids({ limit: 0 })).toHaveLength(1);
  });

  it('refuses malformed filters', async () => {
    const bad = [
      { jobId: 'nope' },
      { stage: 'viva' },
      { outcome: 'borderline' },
      { cursor: 'garbage' },
    ] as unknown as Parameters<typeof oversight.overrides>[1][];
    for (const f of bad)
      expect(await oversight.overrides(admin, f)).toMatchObject({
        ok: false,
        error: { code: 'validation_failed' },
      });
  });

  it('refuses the wrong role or no second factor before any query', async () => {
    const trap = new Proxy({}, { get: () => expect.unreachable('database touched') }) as Db;
    const guarded = createOversight({ db: trap, jobs });
    const forbidden = { ok: false, error: { code: 'forbidden' } };
    expect(await guarded.overrides(recruiter, {})).toMatchObject(forbidden);
    for (const user of [staff('panel_member'), staff('system_admin'), staff('candidate')]) {
      expect(await guarded.stats(user, JOB)).toMatchObject(forbidden);
      expect(await guarded.overrides(user, {})).toMatchObject(forbidden);
    }
    expect((await guarded.stats(staff('hr_admin', false), JOB)).ok).toBe(false);
    expect((await guarded.overrides(staff('hr_admin', false), {})).ok).toBe(false);
  });
});
