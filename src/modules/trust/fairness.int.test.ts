import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createAuditSampling, type AuditSampling } from '@/modules/pipeline';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { withTx } from '@/shared/db/client';
import { newId, type Clock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createFairness, createPauses, type Fairness, type FairnessStage, type Pauses } from './index';

let t: TestDb;
let pauses: Pauses;
let fairness: Fairness;
let sampling: AuditSampling;
let job: string;
const knownJobs = new Set<string>();
const jobs = {
  getJobTitles: async (ids: string[]) =>
    new Map(ids.filter((id) => knownJobs.has(id)).map((id) => [id, { titleBn: 'পদ', titleEn: 'Officer' }])),
};

// A clock the tests move: with a fixed one nothing would ever be "after" a lift.
let now = 0;
const clock: Clock = { now: () => new Date(now) };
const tick = (minutes = 1) => {
  now += minutes * 60_000;
};

const staff = (role: string, mfaVerified = true): SessionUser =>
  ({
    id: '00000000-0000-4000-8000-0000000000a1',
    sessionId: 's',
    email: 'hr@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified,
  }) as SessionUser;
const admin = staff('hr_admin');
const recruiter = staff('hr_recruiter');

beforeAll(async () => {
  t = await startTestDb();
  const audit = createAuditWriter(clock);
  pauses = createPauses({ db: t.db, clock, audit });
  fairness = createFairness({ db: t.db, pauses, jobs, limitPct: 80 });
  sampling = createAuditSampling({
    db: t.db,
    clock,
    audit,
    publisher: { publish: async () => {} },
    screening: async () => null,
    onReviewed: pauses.evaluateAudit,
  });
});
afterAll(async () => t?.stop());
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE pipeline.audit_samples, pipeline.decisions, pipeline.applications, pipeline.candidates,
     trust.decline_pauses CASCADE`,
  );
  await c.end();
  now = Date.parse('2026-12-12T04:00:00.000Z');
  job = newId();
  knownJobs.add(job);
});

type Gender = 'female' | 'male' | 'other';
type Person = { gender: Gender; jobId?: string; consent?: string; purged?: boolean; status?: string };
async function apply(p: Person): Promise<string> {
  const id = newId();
  const candidate = p.purged ? null : newId();
  if (candidate)
    await t.pool.query(
      `INSERT INTO pipeline.candidates (id, user_id, full_name, phone, district, gender, university, preferred_locale)
       VALUES ($1, $2, 'X', '01700000000', 'Dhaka', $3, 'BUET', 'en')`,
      [candidate, newId(), p.gender],
    );
  await t.pool.query(
    `INSERT INTO pipeline.applications (id, candidate_id, job_posting_id, job_config_version_id, status,
       education_level, subject, passing_year, experience_years, consent_version, consented_at, submitted_at, status_changed_at)
     VALUES ($1, $2, $3, $3, $4, 'bachelor', 'x', 2020, 1, $5, $6, $6, $6)`,
    [id, candidate, p.jobId ?? job, p.status ?? 'screening', p.consent ?? 'consent.v2', clock.now()],
  );
  return id;
}

/** Every decision gets its own instant, so the order of the cohort is never a tie. */
async function decide(
  applicationId: string,
  outcome: string,
  stage: FairnessStage = 'screening',
  actor = stage === 'viva' ? 'human' : 'system',
): Promise<string> {
  now += 1000;
  const r = await t.pool.query(
    `INSERT INTO pipeline.decisions (application_id, stage, outcome, actor_type, is_override, decided_at)
     VALUES ($1, $2, $3, $4, false, $5) RETURNING id`,
    [applicationId, stage, outcome, actor, clock.now()],
  );
  return r.rows[0].id;
}

/** `n` applications of one gender; the first `passed` of them pass. */
async function decided(
  gender: Gender,
  passed: number,
  n: number,
  o: { stage?: FairnessStage; jobId?: string } = {},
) {
  const [pass, fail] = o.stage === 'viva' ? ['selected', 'not_selected'] : ['advance', 'decline'];
  const out: { applicationId: string; decisionId: string }[] = [];
  for (let i = 0; i < n; i++) {
    const applicationId = await apply({ gender, jobId: o.jobId });
    out.push({ applicationId, decisionId: await decide(applicationId, i < passed ? pass! : fail!, o.stage) });
  }
  return out;
}

/** 10 of 10 men and 1 of 10 women pass: a ratio of 0.1 at 4 standard errors. */
const breach = async (o: { stage?: FairnessStage; jobId?: string } = {}) => [
  ...(await decided('male', 10, 10, o)),
  ...(await decided('female', 1, 10, o)),
];

const check = () => withTx(t.db, (tx) => fairness.check(tx, clock.now()));
const active = async (reason?: string) => {
  const r = await pauses.list(recruiter, { jobPostingId: job, activeOnly: true });
  if (!r.ok) throw r.error;
  return r.value.filter((p) => !reason || p.reason === reason);
};
const lift = async (reason: string) => {
  const [p] = await active(reason);
  const r = await pauses.lift(admin, p!.id, 'Looked at the cases, resuming');
  if (!r.ok) throw r.error;
};
const pausedEntries = async () =>
  (
    await t.pool.query(
      `SELECT data FROM trust.audit_log WHERE action = 'trust.decline_paused' AND data->>'jobPostingId' = $1`,
      [job],
    )
  ).rows.map((r) => r.data);
const results = async (stage: FairnessStage = 'screening') => {
  const r = await fairness.forJob(admin, job);
  if (!r.ok) throw r.error;
  return r.value[stage];
};
const gender = async (group: string, stage?: FairnessStage) =>
  (await results(stage)).lines.gender.find((l) => l.group === group)!;

describe('INT-FAIR definition: pass, and who is counted', () => {
  const passed = { state: 'warning', size: '10-19', ratePct: 60 };
  const notPassed = { state: 'warning', size: '10-19', ratePct: 50 };
  const notCounted = { state: 'too_few', size: null, ratePct: null, ratio: null };
  type Case = [
    name: string,
    person: Partial<Person>,
    outcomes: string[],
    expected: object,
    stage?: FairnessStage,
  ];
  const cases: Case[] = [
    ['waiting', {}, [], notCounted],
    ['borderline and not yet decided', { status: 'screen_review' }, ['borderline'], notCounted],
    ['borderline, then advanced by a person', {}, ['borderline', 'human:advance'], passed],
    ['borderline, then declined by a person', {}, ['borderline', 'human:decline'], notPassed],
    ['failed the eligibility rules', { status: 'declined' }, ['decline'], notPassed],
    ['declined, then reversed by a person', {}, ['decline', 'human:advance'], notPassed],
    ['withdrew before a decision', { status: 'withdrawn' }, [], notCounted],
    ['lapsed while borderline', { status: 'lapsed' }, ['borderline'], notCounted],
    ['withdrew after a decision', { status: 'withdrawn' }, ['advance'], passed],
    ['applied under consent.v1', { consent: 'consent.v1' }, ['advance'], notCounted],
    ['candidate data deleted', { purged: true }, ['advance'], notCounted],
    ['selected at the viva', {}, ['human:selected'], passed, 'viva'],
    ['not selected at the viva', {}, ['human:not_selected'], notPassed, 'viva'],
    ['missed the viva', { status: 'lapsed' }, [], notCounted, 'viva'],
  ];
  // The person under test joins 9 others of gender "other", 5 of whom passed: 10 are shown, 9 are not.
  it.each(cases)('%s', async (_name, person, outcomes, expected, stage = 'screening') => {
    const id = await apply({ gender: 'other', ...person });
    for (const o of outcomes) {
      const [outcome, actor] = o.split(':').reverse() as [string, string?];
      await decide(id, outcome, stage, actor);
    }
    await decided('other', 5, 9, { stage });
    await decided('male', 11, 11, { stage });
    expect(await gender('other', stage)).toMatchObject(expected);
    expect(await gender('male', stage)).toMatchObject({ size: '10-19', ratePct: 100 });
  });

  it('a decline held by a pause is not counted until a person decides', async () => {
    const held = await apply({ gender: 'other' });
    await breach({ stage: 'assessment' });
    await check();
    const gate = await pauses.gateBand(t.db, job, 'assessment', 'decline');
    expect(gate).toEqual({ band: 'borderline', held: true });
    await decide(held, gate.band, 'assessment');
    await decided('other', 5, 9, { stage: 'assessment' });
    await decided('male', 1, 1, { stage: 'assessment' });
    // 30 counted without the held one, so the 9 others stay hidden.
    expect(await gender('other', 'assessment')).toMatchObject(notCounted);
    await decide(held, 'advance', 'assessment', 'human');
    await decided('male', 9, 9, { stage: 'assessment' });
    expect(await gender('other', 'assessment')).toMatchObject({ size: '10-19', ratePct: 60 });
  });
});

describe('INT-FAIR what the output reveals', () => {
  it('F3: 9 more decisions or one reversal change nothing; the 10th does', async () => {
    await decided('female', 5, 9);
    const others = await decided('other', 5, 10);
    await decided('male', 21, 21);
    const before = await results();
    expect(before.lines.gender.map((l) => [l.group, l.size, l.ratePct])).toEqual([
      ['female', null, null],
      ['male', '20-49', 100],
      ['other', '10-19', 50],
      ['not_stated', null, null],
    ]);

    await decided('female', 9, 9);
    expect(await results()).toEqual(before);

    await decide(others.at(-1)!.applicationId, 'advance', 'screening', 'human');
    expect(await results()).toEqual(before);

    await decided('male', 1, 1);
    expect(await results()).not.toEqual(before);
    expect(await gender('female')).toMatchObject({ size: '10-19', ratePct: 80 }); // 14 of 18
  });

  it('holds no exact count under any key, and an extra argument changes nothing', async () => {
    await decided('female', 1, 13);
    await decided('male', 16, 17);
    expect((await results()).breach).not.toBeNull(); // so its keys are looked at too
    const plain = await fairness.forJob(admin, job);
    const keys = new Set<string>();
    JSON.stringify(plain, (k, v) => {
      if (k && !/^\d+$/.test(k)) keys.add(k);
      return v;
    });
    expect([...keys].sort()).toEqual(
      [
        ...['ok', 'value', 'screening', 'assessment', 'viva', 'lines', 'limit', 'breach'],
        ...['gender', 'division', 'university_type', 'group', 'state', 'size', 'ratePct', 'ratio'],
        'dimension',
      ].sort(),
    );
    const loose = fairness.forJob as (...args: unknown[]) => Promise<unknown>;
    expect(await loose(admin, job, { since: clock.now(), gender: 'female' })).toEqual(plain);
  });

  it('counts one job at a time', async () => {
    const other = newId();
    await breach({ jobId: other });
    await decided('male', 3, 10);
    expect(await gender('male')).toMatchObject({ state: 'no_ratio', size: '10-19', ratePct: 30 });
    expect(await gender('female')).toMatchObject({ state: 'too_few' });
  });

  it('a malformed or unknown job is not found; a job with no applications has only small groups', async () => {
    for (const id of ['nope', `${job}'; --`, newId()]) {
      const r = await fairness.forJob(admin, id);
      expect(!r.ok && r.error.code, id).toBe('not_found');
    }
    const r = await fairness.forJob(admin, job);
    if (!r.ok) throw r.error;
    for (const { lines, breach: b } of Object.values(r.value)) {
      expect(b).toBeNull();
      for (const l of Object.values(lines).flat())
        expect(l).toMatchObject({ state: 'too_few', size: null, ratePct: null, ratio: null });
    }
  });

  it('refuses everyone but an HR admin with a second factor, before any query', async () => {
    const touched = () => {
      throw new Error('queried before the role check');
    };
    const locked = createFairness({
      db: new Proxy({}, { get: touched }) as never,
      pauses,
      jobs: { getJobTitles: touched },
      limitPct: 80,
    });
    const users = ['hr_recruiter', 'panel', 'sys_admin', 'employee', 'candidate'].map((r) => staff(r));
    for (const user of [...users, staff('hr_admin', false)]) {
      const r = await locked.forJob(user, job);
      expect(!r.ok && r.error.code, user.role).toBe('forbidden');
    }
  });
});

describe('INT-PAUSE-01 fairness pause', () => {
  it('a breach at screening pauses screening only, with one audit entry and no group data', async () => {
    await breach();
    await decided('male', 6, 10, { stage: 'assessment' });
    await decided('female', 6, 10, { stage: 'assessment' });
    expect(await check()).toBe(1);
    expect(await pauses.isActive(t.db, job, 'screening')).toBe(true);
    expect(await pauses.isActive(t.db, job, 'assessment')).toBe(false);

    const metric = { dimension: 'gender', ratio: 0.1, limit: 0.8 };
    expect((await active()).map((p) => [p.reason, p.stage, p.metric])).toEqual([
      ['adverse_impact', 'screening', metric],
    ]);
    // toEqual checks the exact keys, so a group name or a count added later fails here.
    expect(await pausedEntries()).toEqual([
      { jobPostingId: job, stage: 'screening', reason: 'adverse_impact', metric },
    ]);
    expect((await verifyChain(t.db)).intact).toBe(true);

    expect(await pauses.gateBand(t.db, job, 'screening', 'decline')).toEqual({
      band: 'borderline',
      held: true,
    });
    expect(await pauses.gateBand(t.db, job, 'screening', 'advance')).toEqual({
      band: 'advance',
      held: false,
    });
  });

  it('a warning that is not a breach does not pause', async () => {
    await decided('male', 9, 10);
    await decided('female', 7, 10);
    expect(await gender('female')).toMatchObject({ state: 'warning' });
    expect(await check()).toBe(0);
  });

  it('a breach at the viva never pauses', async () => {
    await breach({ stage: 'viva' });
    expect((await results('viva')).breach).toEqual({ dimension: 'gender', ratio: 0.1 });
    expect(await check()).toBe(0);
    expect(await active()).toEqual([]);
  });

  it('skips a job with no counted decision in the last 24 hours', async () => {
    await breach();
    // A borderline is a recent decision, but not a counted one.
    tick(25 * 60);
    await decide(await apply({ gender: 'female' }), 'borderline');
    expect(await check()).toBe(0);
    tick(-2 * 60);
    expect(await check()).toBe(1);
  });

  it('two checks in a row give one pause and one audit entry', async () => {
    await breach();
    expect(await check()).toBe(1);
    tick(60);
    expect(await check()).toBe(0);
    expect(await active()).toHaveLength(1);
    expect(await pausedEntries()).toHaveLength(1);
  });

  it('two checks at once give one pause and one audit entry', async () => {
    await breach();
    // Neither may write before both have counted, so both ask for the pause.
    let waiting = 0;
    let release = () => {};
    const both = new Promise<void>((resolve) => (release = resolve));
    const racing = createFairness({
      db: t.db,
      jobs,
      limitPct: 80,
      pauses: {
        ...pauses,
        trigger: async (tx, p) => {
          if (++waiting === 2) release();
          await both;
          return pauses.trigger(tx, p);
        },
      },
    });
    const run = () => withTx(t.db, (tx) => racing.check(tx, clock.now()));
    expect(await Promise.all([run(), run()])).toEqual([1, 1]);
    expect(await active()).toHaveLength(1);
    expect(await pausedEntries()).toHaveLength(1);
    expect((await verifyChain(t.db)).intact).toBe(true);
  });

  it('starts pauses in job and stage order, after all the counting', async () => {
    const pair = [job, newId()].sort() as [string, string];
    await breach({ jobId: pair[1], stage: 'screening' });
    await breach({ jobId: pair[1], stage: 'assessment' });
    await breach({ jobId: pair[0], stage: 'screening' });
    const calls: string[] = [];
    const spied = createFairness({
      db: t.db,
      jobs,
      limitPct: 80,
      pauses: {
        ...pauses,
        latest: (...args) => {
          calls.push('count');
          return pauses.latest(...args);
        },
        trigger: async (tx, p) => {
          calls.push(`${p.jobPostingId} ${p.stage}`);
          return pauses.trigger(tx, p);
        },
      },
    });
    expect(await withTx(t.db, (tx) => spied.check(tx, clock.now()))).toBe(3);
    expect(calls).toEqual([
      ...['count', 'count', 'count'],
      `${pair[0]} screening`,
      `${pair[1]} assessment`,
      `${pair[1]} screening`,
    ]);
  });

  it('runs hourly at minute 5, Dhaka time, for the tick it was fired for', async () => {
    await breach();
    const crons: unknown[][] = [];
    fairness.register({ registerCron: (...args) => void crons.push(args) });
    expect(crons.map((c) => c.slice(0, 3))).toEqual([['trust.fairness-check', '5 * * * *', 'Asia/Dhaka']]);
    const fn = crons[0]![3] as (firedAt: Date, tx: unknown) => Promise<void>;
    await withTx(t.db, (tx) => fn(new Date(now + 25 * 3_600_000), tx));
    expect(await active()).toEqual([]);
    await withTx(t.db, (tx) => fn(clock.now(), tx));
    expect(await active()).toHaveLength(1);
  });

  it('after a lift only applications that entered the stage later can pause it again', async () => {
    // 1. A breach pauses the job; twenty more are held.
    await breach();
    expect(await check()).toBe(1);
    tick();
    const held: { id: string; passes: boolean }[] = [];
    for (let i = 0; i < 20; i++) {
      const id = await apply({ gender: i < 10 ? 'male' : 'female' });
      await decide(id, 'borderline');
      held.push({ id, passes: i <= 10 }); // all 10 men and 1 woman
    }
    // 2. The lift holds.
    tick();
    await lift('adverse_impact');
    tick();
    expect(await check()).toBe(0);
    // 3. Clearing the queue does not pause the job again.
    for (const h of held) await decide(h.id, h.passes ? 'advance' : 'decline', 'screening', 'human');
    tick();
    expect(await check()).toBe(0);
    expect(await active()).toEqual([]);
    // The dashboard still shows the whole job.
    expect((await results()).breach).toEqual({ dimension: 'gender', ratio: 0.1 });
    // 4. New applications with the same split do.
    await breach();
    expect(await check()).toBe(1);
    expect(await active()).toHaveLength(1);
    expect(await pausedEntries()).toHaveLength(2);
  });
});

describe('INT-PAUSE-01 separate causes', () => {
  /** Samples the given decisions for the 5% audit, without reviewing them. */
  async function sample(rows: { decisionId: string }[]): Promise<string[]> {
    const ids: string[] = [];
    for (const { decisionId } of rows) {
      const r = await t.pool.query(
        `INSERT INTO pipeline.audit_samples (decision_id, job_posting_id, stage, sample_day)
         VALUES ($1, $2, 'screening', '2026-12-12') RETURNING id`,
        [decisionId, job],
      );
      ids.push(r.rows[0].id);
    }
    return ids;
  }
  async function review(sampleIds: string[], agreeing: number) {
    for (const [i, id] of sampleIds.entries()) {
      tick();
      const r = await sampling.review(recruiter, id, { agree: i < agreeing, reason: 'Does not look right' });
      if (!r.ok) throw r.error;
    }
  }
  const reasons = async () => (await active()).map((p) => p.reason).sort();

  it('an agreement pause starts during a fairness pause and outlives it', async () => {
    const samples = await sample(await breach());
    await check();
    expect(await reasons()).toEqual(['adverse_impact']);
    await review(samples, 16);
    expect(await reasons()).toEqual(['adverse_impact', 'audit_agreement']);
    tick();
    await lift('adverse_impact');
    expect(await pauses.isActive(t.db, job, 'screening')).toBe(true);
    expect(await pauses.gateBand(t.db, job, 'screening', 'decline')).toEqual({
      band: 'borderline',
      held: true,
    });
  });

  it('a fairness pause starts during an agreement pause', async () => {
    await review(await sample(await breach()), 16);
    expect(await reasons()).toEqual(['audit_agreement']);
    expect(await check()).toBe(1);
    expect(await reasons()).toEqual(['adverse_impact', 'audit_agreement']);
  });

  it('lifting an agreement pause does not reset what the fairness check counts', async () => {
    await review(await sample(await breach()), 16);
    tick();
    await lift('audit_agreement');
    tick();
    expect(await check()).toBe(1);
    expect(await reasons()).toEqual(['adverse_impact']);
  });

  it('lifting a fairness pause does not reset the agreement history', async () => {
    const samples = await sample(await breach());
    await review(samples.slice(0, 10), 0);
    expect(await check()).toBe(1);
    tick();
    await lift('adverse_impact');
    expect(await active()).toEqual([]);
    await review(samples.slice(10), 0);
    expect((await active()).map((p) => [p.reason, p.metric])).toEqual([
      ['audit_agreement', { samples: 20, agreeing: 0, agreement: 0 }],
    ]);
  });
});
