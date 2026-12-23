import { Client } from 'pg';
import { eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createPauses, type Pauses } from '@/modules/trust';
import { createAuditWriter, verifyChain } from '@/shared/audit';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createAuditSampling, type AuditSampling } from './application/audit-sampling';
import { applications, auditSamples, decisions } from './infrastructure/schema';

let t: TestDb;
let rt: JobsRuntime;
let sampling: AuditSampling;
let pauses: Pauses;
const START = Date.parse('2026-12-12T10:00:00.000Z');
let now = START;
const clock: Clock = { now: () => new Date(now) };
const DAY = '2026-12-12'; // Dhaka day containing the decisions below
const JOB = '00000000-0000-4000-8000-0000000000b1';
const staff = (role: string): SessionUser =>
  ({
    id: '00000000-0000-4000-8000-0000000000a1',
    sessionId: 's',
    email: 'hr@shapla.test',
    role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
  }) as SessionUser;
const recruiter = staff('hr_recruiter');
const admin = staff('hr_admin');

async function seed(
  n: number,
  o: { outcome?: string; actorType?: string; status?: string; stage?: string } = {},
) {
  const ids: { applicationId: string; decisionId: string }[] = [];
  for (let i = 0; i < n; i++) {
    const [a] = await t.db
      .insert(applications)
      .values({
        jobPostingId: JOB,
        jobConfigVersionId: JOB,
        status: (o.status ?? 'declined') as 'declined',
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
    const [d] = await t.db
      .insert(decisions)
      .values({
        applicationId: a!.id,
        stage: o.stage ?? 'screening',
        outcome: o.outcome ?? 'decline',
        actorType: o.actorType ?? 'system',
        isOverride: false,
        decidedAt: clock.now(),
      })
      .returning({ id: decisions.id });
    ids.push({ applicationId: a!.id, decisionId: d!.id });
  }
  return ids;
}

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  pauses = createPauses({ db: t.db, clock, audit });
  sampling = createAuditSampling({
    db: t.db,
    clock,
    audit,
    publisher: rt.publisher,
    screening: async () => null,
    onReviewed: pauses.evaluateAudit,
  });
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  now = START;
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE pipeline.audit_samples, pipeline.decisions, pipeline.applications, trust.decline_pauses CASCADE',
  );
  await c.end();
});

describe('INT-AUDIT-SAMPLE', () => {
  it('draws 5% of automatic decisions, and drawing twice adds nothing', async () => {
    await seed(40);
    const before = await audited(t.db, 'audit_sample.drawn', DAY);
    expect(await sampling.draw(DAY)).toBe(2);
    expect(await sampling.draw(DAY)).toBe(0);
    expect(await audited(t.db, 'audit_sample.drawn', DAY)).toEqual([
      ...before,
      { actor: 'system', by: null, data: { count: 2 } },
    ]);
  });

  it('ignores human decisions and borderline outcomes', async () => {
    await seed(5, { actorType: 'human' });
    await seed(5, { outcome: 'borderline' });
    expect(await sampling.draw(DAY)).toBe(0);
  });

  it('groups per job and stage', async () => {
    await seed(1);
    await seed(1, { stage: 'assessment' });
    expect(await sampling.draw(DAY)).toBe(2);
  });

  it('refuses a malformed day', async () => {
    await expect(sampling.draw('nope')).rejects.toThrow();
  });

  it('shows no personal data and hides the sample from candidates and non-reviewers', async () => {
    await seed(1);
    await sampling.draw(DAY);
    const list = await sampling.listPending(recruiter);
    expect(list.ok && list.value).toHaveLength(1);
    const [s] = list.ok ? list.value : [];
    const view = await sampling.getSample(recruiter, s!.sampleId);
    expect(view.ok && Object.keys(view.value).sort()).toEqual(
      [
        'aiBand',
        'canReinstate',
        'candidateCode',
        'fitScore',
        'outcome',
        'redactedCv',
        'sampleDay',
        'sampleId',
        'stage',
      ].sort(),
    );
    expect((await sampling.listPending(staff('candidate'))).ok).toBe(false);
  });

  it('disagree on a decline with reinstate overturns it', async () => {
    const [x] = await seed(1);
    await sampling.draw(DAY);
    const [s] = await t.db.select().from(auditSamples);
    const r = await sampling.review(recruiter, s!.id, {
      agree: false,
      reason: 'Clearly qualified',
      reinstate: true,
    });
    expect(r.ok).toBe(true);
    const [a] = await t.db.select().from(applications).where(eq(applications.id, x!.applicationId));
    expect(a!.status).toBe('assessment_invited');
    expect((await sampling.review(recruiter, s!.id, { agree: true, reason: '' })).ok).toBe(false);
    expect(await audited(t.db, 'audit_sample.reviewed', s!.id)).toEqual([
      {
        actor: 'human',
        by: recruiter.id,
        data: { decisionId: s!.decisionId, stage: 'screening', agree: false, reinstated: true },
      },
    ]);
    expect((await verifyChain(t.db)).intact).toBe(true);
  });

  it('disagree on an advance changes no status', async () => {
    const [x] = await seed(1, { outcome: 'advance', status: 'assessment_invited' });
    await sampling.draw(DAY);
    const [s] = await t.db.select().from(auditSamples);
    const r = await sampling.review(recruiter, s!.id, {
      agree: false,
      reason: 'Should not advance',
      reinstate: true,
    });
    expect(r.ok).toBe(true);
    const [a] = await t.db.select().from(applications).where(eq(applications.id, x!.applicationId));
    expect(a!.status).toBe('assessment_invited');
  });

  it('disagreeing needs a reason of 10 characters', async () => {
    await seed(1);
    await sampling.draw(DAY);
    const [s] = await t.db.select().from(auditSamples);
    const r = await sampling.review(recruiter, s!.id, { agree: false, reason: 'short' });
    expect(!r.ok && r.error.code).toBe('validation_failed');
  });
});

describe('INT-PAUSE-01', () => {
  async function reviewed(agreeing: number, total: number) {
    await seed(total);
    await t.db.insert(auditSamples).values(
      (await t.db.select().from(decisions)).map((d) => ({
        decisionId: d.id,
        jobPostingId: JOB,
        stage: 'screening',
        sampleDay: DAY,
      })),
    );
    const rows = await t.db.select().from(auditSamples);
    for (const [i, s] of rows.entries()) {
      await sampling.review(recruiter, s.id, { agree: i < agreeing, reason: 'Does not look right' });
    }
  }

  it('17/20 agreeing does not pause, 16/20 does', async () => {
    await reviewed(17, 20);
    expect(await pauses.isActive(t.db, JOB, 'screening')).toBe(false);
  });
  it('16/20 pauses, and the pause is in the audit chain', async () => {
    await reviewed(16, 20);
    expect(await pauses.isActive(t.db, JOB, 'screening')).toBe(true);
    expect(await pauses.isActive(t.db, JOB, 'assessment')).toBe(false);
    expect((await verifyChain(t.db)).intact).toBe(true);
  });
  it('a recruiter cannot lift; an admin needs a reason; old samples do not re-trigger', async () => {
    await reviewed(16, 20);
    now += 60_000;
    const list = await pauses.list(recruiter, { jobPostingId: JOB });
    const id = list.ok ? list.value[0]!.id : '';
    expect((await pauses.lift(recruiter, id, 'Looks fine now, resuming')).ok).toBe(false);
    expect((await pauses.lift(admin, id, 'short')).ok).toBe(false);
    expect((await pauses.lift(admin, id, 'Re-checked the rubric, resuming')).ok).toBe(true);
    // One entry, by the admin: the two refused lifts above left none.
    expect(await audited(t.db, 'trust.decline_pause_lifted', id)).toEqual([
      { actor: 'human', by: admin.id, data: { jobPostingId: JOB, stage: 'screening' } },
    ]);
    expect(await pauses.isActive(t.db, JOB, 'screening')).toBe(false);
    // One more disagreeing review: the 20 old samples are before the lift, so only 1 counts.
    // It is on the next Dhaka day, where the 5% draw can pick nothing else.
    now += 86_400_000;
    await seed(1);
    expect(await sampling.draw('2026-12-13')).toBe(1);
    const fresh = await t.db.select().from(auditSamples).where(isNull(auditSamples.reviewedAt));
    expect(fresh).toHaveLength(1);
    const r = await sampling.review(recruiter, fresh[0]!.id, { agree: false, reason: 'Disagree with this' });
    expect(r.ok).toBe(true);
    expect(await pauses.isActive(t.db, JOB, 'screening')).toBe(false);
  });
  it('gateBand holds a decline while paused and leaves an advance alone', async () => {
    await reviewed(16, 20);
    expect(await pauses.gateBand(t.db, JOB, 'screening', 'decline')).toEqual({
      band: 'borderline',
      held: true,
    });
    expect(await pauses.gateBand(t.db, JOB, 'screening', 'advance')).toEqual({
      band: 'advance',
      held: false,
    });
  });
});
