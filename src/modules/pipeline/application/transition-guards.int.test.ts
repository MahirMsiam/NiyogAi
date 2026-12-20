import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJobs, TEMPLATE_DEFAULTS, type Jobs } from '@/modules/jobs';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { DomainError, err, fixedClock, ok, SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { FORM, PDF } from '../../../../tests/helpers/cv';
import { startTestDb, type TestDb } from '../../../../tests/helpers/db';
import { createPipeline, type Pipeline } from '../index';

let t: TestDb;
let rt: JobsRuntime;
let jobs: Jobs;
let jobId: string;
let pipeline: Pipeline;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const admin = { id: '00000000-0000-4000-8000-0000000000a1', role: 'hr_admin' as const };
const hr = { type: 'human' as const, id: admin.id };
const rahim = {
  id: '00000000-0000-4000-8000-0000000000c1',
  email: 'rahim@candidate.test',
  role: 'candidate' as const,
};
const CLOSES = '2026-12-31T18:00:00.000Z'; // 00:00 on 1 January in Dhaka

let mkPipeline: () => Pipeline;
beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  const audit = createAuditWriter(clock);
  const notify = createNotify({ db: t.db, publisher: rt.publisher, email: createFakeEmailPort(), clock });
  notify.register(rt);
  // publish() only enqueues for registered handlers, so stand in for the Level 1 screener.
  rt.registerHandler('test.submitted', 'ApplicationSubmitted', async () => {});
  await rt.start({ worker: false });
  jobs = createJobs({ db: t.db, clock, audit, publisher: rt.publisher });
  mkPipeline = () =>
    createPipeline({
      db: t.db,
      clock,
      audit,
      publisher: rt.publisher,
      notify,
      jobs,
      files: createFileStore(t.db),
    });
  pipeline = mkPipeline();
});
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  pipeline = mkPipeline(); // a guard registers once per pipeline
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    `TRUNCATE jobs.job_config_versions, jobs.job_postings, jobs.positions, pipeline.decisions,
     pipeline.applications, pipeline.candidates, storage.files, platform.idempotency_keys, notify.emails CASCADE`,
  );
  await c.query('DELETE FROM pgboss.job');
  await c.end();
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
    closesAt: new Date(CLOSES),
  });
  if (!job.ok) throw job.error;
  jobId = job.value.id;
  await jobs.setJobConfig(admin, jobId, {
    eligibility: { minEducationLevel: 'bachelor', allowedSubjects: [], minExperienceYears: 0 },
    screeningRubric: {
      criteria: [
        { id: 'k', labelBn: 'a', labelEn: 'a', weight: 100, descriptors: { 0: 'a', 2: 'b', 4: 'c' } },
      ],
    },
    ...TEMPLATE_DEFAULTS,
  });
  await jobs.publishJob(admin, job.value.id);
});

const applied = async () => {
  const r = await pipeline.apply({
    user: rahim,
    jobSlug: 'mio',
    form: FORM,
    cv: { bytes: PDF, fileName: 'cv.pdf' },
    now: clock.now(),
  });
  if (!r.ok) throw r.error;
  return r.value.applicationId;
};
const setStatus = async (id: string, status: string) => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query('UPDATE pipeline.applications SET status = $1 WHERE id = $2', [status, id]);
  await c.end();
};
const state = async (id: string) => {
  const s = await t.db.execute(sql`SELECT status FROM pipeline.applications WHERE id = ${id}`);
  const a = await t.db.execute(
    sql`SELECT count(*) AS n FROM trust.audit_log WHERE entity_id = ${id} AND action = 'application.transitioned'`,
  );
  return { status: s.rows[0]!.status, audits: Number(a.rows[0]!.n) };
};
const vivaApp = async () => {
  const id = await applied();
  await setStatus(id, 'viva_scheduled');
  return id;
};

describe('transition guards', () => {
  it('refuses to register a second guard for the same event', () => {
    pipeline.guards.register('complete_viva', async () => ok(undefined));
    expect(() => pipeline.guards.register('complete_viva', async () => ok(undefined))).toThrow(/already/);
  });

  it('refuses a guarded event when no guard is registered', async () => {
    const id = await vivaApp();
    const r = await pipeline.transition({ applicationId: id, event: 'complete_viva', actor: hr });
    expect(!r.ok && r.error.code).toBe('forbidden');
    expect(!r.ok && r.error.details).toEqual({ reason: 'guard_missing' });
    expect(await state(id)).toEqual({ status: 'viva_scheduled', audits: 0 });
  });

  it('refuses when the guard refuses', async () => {
    const id = await vivaApp();
    pipeline.guards.register('complete_viva', async () => err(new DomainError('conflict', 'not yet')));
    const r = await pipeline.transition({ applicationId: id, event: 'complete_viva', actor: hr });
    expect(!r.ok && r.error.code).toBe('conflict');
    expect(await state(id)).toEqual({ status: 'viva_scheduled', audits: 0 });
  });

  it('applies the transition when the guard allows it', async () => {
    const id = await vivaApp();
    const guard = vi.fn(async () => ok(undefined));
    pipeline.guards.register('complete_viva', guard);
    const r = await pipeline.transition({ applicationId: id, event: 'complete_viva', actor: hr });
    expect(r.ok).toBe(true);
    expect(guard).toHaveBeenCalledWith(expect.anything(), {
      applicationId: id,
      event: 'complete_viva',
      actor: hr,
    });
    expect(await state(id)).toEqual({ status: 'viva_completed', audits: 1 });
  });

  it('refuses a system actor before the guard runs', async () => {
    const id = await vivaApp();
    const guard = vi.fn(async () => ok(undefined));
    pipeline.guards.register('complete_viva', guard);
    const r = await pipeline.transition({ applicationId: id, event: 'complete_viva', actor: SYSTEM });
    expect(!r.ok && r.error.code).toBe('human_decision_required');
    expect(guard).not.toHaveBeenCalled();
  });

  it('never calls guards for an event that is not guarded', async () => {
    const id = await applied();
    const guard = vi.fn(async () => ok(undefined));
    pipeline.guards.register('complete_viva', guard);
    const r = await pipeline.transition({ applicationId: id, event: 'start_screening', actor: SYSTEM });
    expect(r.ok).toBe(true);
    expect(guard).not.toHaveBeenCalled();
  });

  describe('offer events', () => {
    const CASES = [
      ['send_offer', 'selected', SYSTEM],
      ['accept_offer', 'offered', { type: 'candidate' as const, id: rahim.id }],
      ['decline_offer', 'offered', { type: 'candidate' as const, id: rahim.id }],
      ['withdraw_offer', 'offered', hr],
    ] as const;

    it.each(CASES)('%s is refused with no guard registered', async (event, from, actor) => {
      const id = await applied();
      await setStatus(id, from);
      const r = await pipeline.transition({ applicationId: id, event, actor, reason: 'Withdrawn by HR' });
      expect(!r.ok && r.error.code).toBe('forbidden');
      expect(!r.ok && r.error.details).toEqual({ reason: 'guard_missing' });
      expect(await state(id)).toEqual({ status: from, audits: 0 });
    });

    it('withdraw_offer moves offered to selected with a real reason', async () => {
      const id = await applied();
      await setStatus(id, 'offered');
      pipeline.guards.register('withdraw_offer', async () => ok(undefined));
      const r = await pipeline.transition({
        applicationId: id,
        event: 'withdraw_offer',
        actor: hr,
        reason: 'Salary revised',
      });
      expect(r.ok).toBe(true);
      expect(await state(id)).toEqual({ status: 'selected', audits: 1 });
    });

    it('withdraw_offer with a 3-character reason is refused', async () => {
      const id = await applied();
      await setStatus(id, 'offered');
      pipeline.guards.register('withdraw_offer', async () => ok(undefined));
      const r = await pipeline.transition({
        applicationId: id,
        event: 'withdraw_offer',
        actor: hr,
        reason: 'abc',
      });
      expect(!r.ok && r.error.code).toBe('validation_failed');
      expect(await state(id)).toEqual({ status: 'offered', audits: 0 });
    });

    it('a system actor on withdraw_offer is refused before the guard runs', async () => {
      const id = await applied();
      await setStatus(id, 'offered');
      const guard = vi.fn(async () => ok(undefined));
      pipeline.guards.register('withdraw_offer', guard);
      const r = await pipeline.transition({
        applicationId: id,
        event: 'withdraw_offer',
        actor: SYSTEM,
        reason: 'Salary revised',
      });
      expect(!r.ok && r.error.code).toBe('human_decision_required');
      expect(guard).not.toHaveBeenCalled();
    });
  });
});
