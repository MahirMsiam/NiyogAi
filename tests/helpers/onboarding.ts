import { Client } from 'pg';
import { sql } from 'drizzle-orm';
import type { SessionUser } from '@/modules/identity';
import { createOnboarding } from '@/modules/onboarding';
import { createFakeEmailPort, createNotify } from '@/modules/notify';
import { createPipeline } from '@/modules/pipeline';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter, type AuditWriter } from '@/shared/audit';
import type { JobsRuntime, EventPublisher } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import type { VerifyInput, VerifyResult } from '@/modules/onboarding';
import type { TestDb } from './db';

export const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const JOB = U(900);
export const CONFIG = U(901);

export const sessionUser = (id: string, role: string, locale: 'bn' | 'en' = 'en'): SessionUser =>
  ({
    id,
    sessionId: 's',
    email: `${id.slice(-6)}@shapla.test`,
    role,
    accessLevel: 1,
    locale,
    mfaEnrolled: true,
    mfaVerified: true,
  }) as SessionUser;

export const HR = sessionUser(U(1), 'hr_recruiter');
export const HR2 = sessionUser(U(2), 'hr_recruiter');
export const ADMIN = sessionUser(U(3), 'hr_admin');
export const ADMIN2 = sessionUser(U(4), 'hr_admin');
export const PANEL = sessionUser(U(5), 'panel');
export const SYS = sessionUser(U(6), 'sys_admin');
export const CAND = sessionUser(U(7), 'candidate');
export const CAND2 = sessionUser(U(8), 'candidate');
export const EMP = sessionUser(CAND.id, 'employee');
export const EMP2 = sessionUser(CAND2.id, 'employee');
export const ALL_USERS = [HR, HR2, ADMIN, ADMIN2, PANEL, SYS, CAND, CAND2];
/** A base64 AES key for the tests (32 bytes of 7). */
export const KEY = Buffer.alloc(32, 7).toString('base64');

/** Everything a test needs around the onboarding module: fake jobs, roles, email, clock and a failing publisher. */
export function createWorld(t: TestDb, rt: JobsRuntime) {
  const w = {
    now: new Date('2026-12-20T12:00:00.000Z'),
    expiryDays: 7,
    /** Overrides for the frozen job config the check-in thresholds come from. */
    rules: {} as Record<string, unknown>,
    position: {
      positionId: U(950),
      titleBn: 'মেডিক্যাল অফিসার',
      titleEn: 'Medical Officer',
      accessLevel: 3,
      salaryMin: 28000,
      salaryMax: 35000,
    },
    roles: new Map<string, string>(ALL_USERS.map((u) => [u.id, u.role])),
    failOn: null as string | null,
    port: createFakeEmailPort(),
    /** What the test verifier answers; a function that throws makes the verifier crash. */
    verify: ((): VerifyResult => ({ outcome: 'match', reason: 'ok' })) as (i: VerifyInput) => VerifyResult,
  };
  const clock: Clock = { now: () => w.now };
  const audit: AuditWriter = createAuditWriter(clock);
  const publisher: EventPublisher = {
    publish: async (tx, event, o) => {
      if (w.failOn === event.type) throw new Error(`publisher down: ${event.type}`);
      return rt.publisher.publish(tx, event, o);
    },
  };
  const jobs = {
    getPositionForJob: async () => ({ ...w.position }),
    getConfigVersion: async () => ({
      offerExpiryDays: w.expiryDays,
      checkInHighBelow: 2.5,
      checkInMediumBelow: 3.5,
      checkInLeaveAtMost: 2,
      ...w.rules,
    }),
    getJobTitles: async (ids: string[]) =>
      new Map(ids.map((i) => [i, { titleBn: 'পদ', titleEn: 'Officer' }])),
  } as never;
  const identity = {
    getRoles: async (ids: string[]) =>
      new Map(ids.filter((i) => w.roles.has(i)).map((i) => [i, w.roles.get(i)!])),
    getEmail: async (id: string) => `${id.slice(-6)}@shapla.test`,
    emailsWithRole: async (roles: string[]) =>
      ALL_USERS.filter((u) => roles.includes(u.role)).map((u) => ({ email: u.email, locale: u.locale })),
  } as never;
  const files = createFileStore(t.db);
  const notify = createNotify({ db: t.db, publisher, email: w.port, clock });
  notify.register(rt);
  const pipeline = createPipeline({
    db: t.db,
    clock,
    audit,
    publisher,
    jobs,
    notify: {},
    files: {},
  } as never);
  const onboarding = createOnboarding({
    db: t.db,
    clock,
    audit,
    publisher,
    notify,
    jobs,
    identity,
    pipeline,
    appUrl: 'http://app.test',
    files,
    dataEncryptionKey: KEY,
    verifier: { name: 'test', verify: async (i) => w.verify(i) },
  });

  onboarding.register(rt);

  /** A selected application for the candidate, an offer drafted by HR and approved by a second admin. */
  async function approvedOffer(
    userId: string = CAND.id,
    fullName = 'Rahim Uddin',
    jobPostingId: string = JOB,
  ) {
    const applicationId = await seedApp('selected', userId, fullName, jobPostingId);
    const d = await onboarding.offers.draft(HR, {
      applicationId,
      salary: 30000,
      joiningDate: '2027-01-15',
      location: 'Dhaka',
      reportingManagerName: 'Karim Hasan',
      reportingManagerEmail: 'karim@example.test',
    });
    if (!d.ok) throw d.error;
    const a = await onboarding.offers.approve(ADMIN, {
      offerId: d.value.id,
      expectedVersion: d.value.version,
    });
    if (!a.ok) throw a.error;
    return { applicationId, offerId: a.value.id };
  }

  /** Accepts an approved offer, so the user becomes an employee (the role changes by an event the test world does not run). */
  async function hire(user = CAND, fullName = 'Rahim Uddin', jobPostingId: string = JOB) {
    const { offerId } = await approvedOffer(user.id, fullName, jobPostingId);
    const r = await onboarding.offers.accept(user, { offerId, fullName, ip: null });
    if (!r.ok) throw r.error;
    return { employeeId: r.value.employeeId, offerId };
  }

  /** A candidate and one application in the given status. */
  async function seedApp(
    status: string,
    userId: string = CAND.id,
    fullName = 'Rahim Uddin',
    jobPostingId: string = JOB,
  ) {
    const [c] = await t.db
      .insert(candidates)
      .values({
        userId,
        fullName,
        phone: '01700000000',
        district: 'Dhaka',
        university: 'DU',
        preferredLocale: 'en',
      })
      .onConflictDoUpdate({ target: candidates.userId, set: { fullName } })
      .returning({ id: candidates.id });
    const [a] = await t.db
      .insert(applications)
      .values({
        candidateId: c!.id,
        jobPostingId,
        jobConfigVersionId: CONFIG,
        status: status as never,
        educationLevel: 'bachelor',
        subject: 'x',
        passingYear: 2020,
        experienceYears: 1,
        consentVersion: 'v1',
        consentedAt: w.now,
        submittedAt: w.now,
        statusChangedAt: new Date('2026-12-01T00:00:00Z'),
      })
      .returning({ id: applications.id });
    return a!.id;
  }

  let baseSeq = 0;
  async function reset() {
    w.now = new Date('2026-12-20T12:00:00.000Z');
    w.expiryDays = 7;
    w.rules = {};
    w.position.salaryMin = 28000;
    w.position.salaryMax = 35000;
    w.position.titleEn = 'Medical Officer';
    w.failOn = null;
    w.port.sent.length = 0;
    const c = new Client({ connectionString: t.migratorUrl });
    await c.connect();
    await c.query(
      'TRUNCATE onboarding.check_ins, onboarding.documents, storage.files, onboarding.employees, onboarding.offers, scheduling.bookings, notify.emails, pipeline.decisions, pipeline.applications, pipeline.candidates CASCADE',
    );
    await c.query('DELETE FROM pgboss.job');
    await c.end();
    baseSeq = Number((await rows(sql`SELECT coalesce(max(seq), 0) AS m FROM trust.audit_log`))[0]!.m);
  }

  const rows = async (query: ReturnType<typeof sql>) => (await t.db.execute(query)).rows;
  const auditRows = (action: string) =>
    rows(
      sql`SELECT actor_id, entity_id, data FROM trust.audit_log WHERE action = ${action} AND seq > ${baseSeq} ORDER BY seq`,
    );
  const statusOf = async (id: string) =>
    String(
      (await rows(sql`SELECT status FROM pipeline.applications WHERE id = ${id}`))[0]?.status ?? 'missing',
    );
  const offerRows = () => rows(sql`SELECT * FROM onboarding.offers ORDER BY created_at`);
  const queued = (type: string) =>
    rows(sql`SELECT data, start_after FROM pgboss.job WHERE data->>'type' = ${type}`);
  const emails = (template: string) =>
    rows(sql`SELECT idempotency_key, "to" FROM notify.emails WHERE template = ${template}`);

  return {
    w,
    clock,
    audit,
    pipeline,
    onboarding,
    seedApp,
    approvedOffer,
    hire,
    reset,
    rows,
    auditRows,
    statusOf,
    offerRows,
    queued,
    emails,
    decisions: () => rows(sql`SELECT 1 FROM pipeline.decisions`),
  };
}

export type World = ReturnType<typeof createWorld>;
