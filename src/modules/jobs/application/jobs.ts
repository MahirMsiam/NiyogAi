import { and, asc, eq, gt, inArray, isNull, lte, max } from 'drizzle-orm';
import { z } from 'zod';
import type { AuditWriter } from '@/shared/audit';
import type { Db, Tx } from '@/shared/db/client';
import { withTx } from '@/shared/db/client';
import { makeEvent, type EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import type { Role } from '@/modules/identity';
import { invalid, jobConfigSchema, validateJobConfig, type JobConfig } from '../domain/config';
import { jobConfigVersions, jobPostings, positions } from '../infrastructure/schema';
import { questionReader } from './questions';

export type PositionTerms = {
  positionId: string;
  titleBn: string;
  titleEn: string;
  accessLevel: number;
  salaryMin: number;
  salaryMax: number;
};

export type StaffActor = { id: string; role: Role };

const ADMIN: readonly Role[] = ['hr_admin'];
const HR: readonly Role[] = ['hr_admin', 'hr_recruiter'];

const allow = (a: StaffActor, roles: readonly Role[]): Result<void> =>
  roles.includes(a.role) ? ok(undefined) : err(new DomainError('forbidden', 'Not allowed for this role'));

const positionInput = z
  .object({
    titleBn: z.string().min(1).max(150),
    titleEn: z.string().min(1).max(150),
    grade: z.string().min(1).max(20),
    accessLevel: z.number().int().min(2).max(5),
    salaryMin: z.number().int().positive(),
    salaryMax: z.number().int().positive(),
  })
  .refine((p) => p.salaryMin <= p.salaryMax, 'salaryMin must not exceed salaryMax');

const jobInput = z
  .object({
    positionId: z.uuid(),
    slug: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .max(80),
    titleBn: z.string().min(1).max(150),
    titleEn: z.string().min(1).max(150),
    descriptionBn: z.string().min(1).max(20_000),
    descriptionEn: z.string().min(1).max(20_000),
    location: z.string().min(1).max(100),
    vacancies: z.number().int().positive().max(10_000),
    opensAt: z.date(),
    closesAt: z.date(),
  })
  .refine((j) => j.opensAt < j.closesAt, 'opensAt must be before closesAt');

export type JobSummary = {
  slug: string;
  titleBn: string;
  titleEn: string;
  location: string;
  vacancies: number;
  closesAt: Date;
};
export type JobDetail = JobSummary & { descriptionBn: string; descriptionEn: string };

export function createJobs(deps: { db: Db; clock: Clock; audit: AuditWriter; publisher: EventPublisher }) {
  const actorOf = (a: StaffActor) => ({ type: 'human' as const, id: a.id });
  const isOpen = (now: Date) =>
    and(eq(jobPostings.status, 'published'), lte(jobPostings.opensAt, now), gt(jobPostings.closesAt, now));
  const summary = {
    slug: jobPostings.slug,
    titleBn: jobPostings.titleBn,
    titleEn: jobPostings.titleEn,
    location: jobPostings.location,
    vacancies: jobPostings.vacancies,
    closesAt: jobPostings.closesAt,
  };

  return {
    ...questionReader(deps.db),

    async createPosition(
      actor: StaffActor,
      input: z.input<typeof positionInput>,
    ): Promise<Result<{ id: string }>> {
      const a = allow(actor, ADMIN);
      if (!a.ok) return a;
      const p = positionInput.safeParse(input);
      if (!p.success) return invalid('Invalid input', p.error.issues);
      return withTx(deps.db, async (tx) => {
        const [row] = await tx.insert(positions).values(p.data).returning({ id: positions.id });
        await deps.audit.append(tx, {
          actor: actorOf(actor),
          action: 'position.created',
          entityType: 'position',
          entityId: row!.id,
        });
        return ok({ id: row!.id });
      });
    },

    async createJob(actor: StaffActor, input: z.input<typeof jobInput>): Promise<Result<{ id: string }>> {
      const a = allow(actor, HR);
      if (!a.ok) return a;
      const p = jobInput.safeParse(input);
      if (!p.success) return invalid('Invalid input', p.error.issues);
      return withTx(deps.db, async (tx) => {
        const [position] = await tx
          .select({ id: positions.id })
          .from(positions)
          .where(eq(positions.id, p.data.positionId));
        if (!position) return err(new DomainError('not_found', 'Position not found'));
        const [row] = await tx
          .insert(jobPostings)
          .values({ ...p.data, createdBy: actor.id })
          .onConflictDoNothing({ target: jobPostings.slug })
          .returning({ id: jobPostings.id });
        if (!row) return err(new DomainError('conflict', 'A job with this slug already exists'));
        await deps.audit.append(tx, {
          actor: actorOf(actor),
          action: 'job.created',
          entityType: 'job_posting',
          entityId: row.id,
        });
        return ok({ id: row.id });
      });
    },

    /** HR admin only, until the first application. Inserts an immutable version and points the job at it. */
    async setJobConfig(
      actor: StaffActor,
      jobId: string,
      input: unknown,
    ): Promise<Result<{ id: string; versionNo: number }>> {
      const a = allow(actor, ADMIN);
      if (!a.ok) return a;
      const v = validateJobConfig(input);
      if (!v.ok) return v;
      return withTx(deps.db, async (tx) => {
        const [job] = await tx
          .select({ rulesLockedAt: jobPostings.rulesLockedAt })
          .from(jobPostings)
          .where(eq(jobPostings.id, jobId))
          .for('update');
        if (!job) return err(new DomainError('not_found', 'Job not found'));
        if (job.rulesLockedAt)
          return err(new DomainError('conflict', 'The rules are locked: applications have arrived'));
        const [last] = await tx
          .select({ n: max(jobConfigVersions.versionNo) })
          .from(jobConfigVersions)
          .where(eq(jobConfigVersions.jobPostingId, jobId));
        const versionNo = (last?.n ?? 0) + 1;
        const [row] = await tx
          .insert(jobConfigVersions)
          .values({ jobPostingId: jobId, versionNo, config: v.value, createdBy: actor.id })
          .returning({ id: jobConfigVersions.id });
        await tx
          .update(jobPostings)
          .set({ currentConfigVersionId: row!.id })
          .where(eq(jobPostings.id, jobId));
        await deps.audit.append(tx, {
          actor: actorOf(actor),
          action: 'job.config_set',
          entityType: 'job_posting',
          entityId: jobId,
          data: { configVersionId: row!.id, versionNo },
        });
        return ok({ id: row!.id, versionNo });
      });
    },

    async publishJob(actor: StaffActor, jobId: string): Promise<Result<void>> {
      const a = allow(actor, ADMIN);
      if (!a.ok) return a;
      return withTx(deps.db, async (tx) => {
        const [job] = await tx.select().from(jobPostings).where(eq(jobPostings.id, jobId)).for('update');
        if (!job) return err(new DomainError('not_found', 'Job not found'));
        if (job.status !== 'draft') return err(new DomainError('conflict', 'Only a draft can be published'));
        if (!job.currentConfigVersionId)
          return err(new DomainError('validation_failed', 'Set the job configuration first'));
        await tx.update(jobPostings).set({ status: 'published' }).where(eq(jobPostings.id, jobId));
        await deps.audit.append(tx, {
          actor: actorOf(actor),
          action: 'job.published',
          entityType: 'job_posting',
          entityId: jobId,
        });
        await deps.publisher.publish(
          tx,
          makeEvent('JobPublished', actorOf(actor), { jobPostingId: jobId }, deps.clock),
        );
        return ok(undefined);
      });
    },

    async closeJob(actor: StaffActor, jobId: string): Promise<Result<void>> {
      const a = allow(actor, HR);
      if (!a.ok) return a;
      return withTx(deps.db, async (tx) => {
        const [job] = await tx
          .select({ status: jobPostings.status })
          .from(jobPostings)
          .where(eq(jobPostings.id, jobId))
          .for('update');
        if (!job) return err(new DomainError('not_found', 'Job not found'));
        if (job.status !== 'published')
          return err(new DomainError('conflict', 'Only a published job can be closed'));
        await tx.update(jobPostings).set({ status: 'closed' }).where(eq(jobPostings.id, jobId));
        await deps.audit.append(tx, {
          actor: actorOf(actor),
          action: 'job.closed',
          entityType: 'job_posting',
          entityId: jobId,
        });
        return ok(undefined);
      });
    },

    listPublishedJobs: (now: Date): Promise<JobSummary[]> =>
      deps.db.select(summary).from(jobPostings).where(isOpen(now)).orderBy(asc(jobPostings.closesAt)),

    async getPublishedJobBySlug(slug: string, now: Date): Promise<JobDetail | null> {
      const [row] = await deps.db
        .select({
          ...summary,
          descriptionBn: jobPostings.descriptionBn,
          descriptionEn: jobPostings.descriptionEn,
        })
        .from(jobPostings)
        .where(and(eq(jobPostings.slug, slug), isOpen(now)));
      return row ?? null;
    },

    async getConfigVersion(id: string): Promise<JobConfig | null> {
      const [row] = await deps.db
        .select({ config: jobConfigVersions.config })
        .from(jobConfigVersions)
        .where(eq(jobConfigVersions.id, id));
      // Older stored versions lack newer fields (offerExpiryDays, vivaBookingWindowDays): apply the schema defaults.
      const parsed = jobConfigSchema.safeParse(row?.config);
      return parsed.success ? parsed.data : (row?.config ?? null);
    },

    /** The position behind a job: title, access level and salary band. null if unknown or malformed. */
    async getPositionForJob(jobPostingId: string): Promise<PositionTerms | null> {
      if (!z.uuid().safeParse(jobPostingId).success) return null;
      const [row] = await deps.db
        .select({
          positionId: positions.id,
          titleBn: positions.titleBn,
          titleEn: positions.titleEn,
          accessLevel: positions.accessLevel,
          salaryMin: positions.salaryMin,
          salaryMax: positions.salaryMax,
        })
        .from(jobPostings)
        .innerJoin(positions, eq(positions.id, jobPostings.positionId))
        .where(eq(jobPostings.id, jobPostingId));
      return row ?? null;
    },

    /** Titles and closing time of any job, open or not. */
    async getJobSchedule(id: string): Promise<{ titleBn: string; titleEn: string; closesAt: Date } | null> {
      const [row] = await deps.db
        .select({
          titleBn: jobPostings.titleBn,
          titleEn: jobPostings.titleEn,
          closesAt: jobPostings.closesAt,
        })
        .from(jobPostings)
        .where(eq(jobPostings.id, id));
      return row ?? null;
    },

    /** Titles for any job, open or not, in one query. */
    async getJobTitles(ids: string[]): Promise<Map<string, { titleBn: string; titleEn: string }>> {
      if (ids.length === 0) return new Map();
      const rows = await deps.db
        .select({ id: jobPostings.id, titleBn: jobPostings.titleBn, titleEn: jobPostings.titleEn })
        .from(jobPostings)
        .where(inArray(jobPostings.id, ids));
      return new Map(rows.map((r) => [r.id, r]));
    },

    /**
     * Locks the job's rules and returns the config version they are locked at. Call it on the
     * transaction that creates the application. Only the first call takes a row lock, so later
     * applications to the same job don't queue behind each other.
     */
    async lockRules(tx: Tx, jobId: string): Promise<string> {
      await tx
        .update(jobPostings)
        .set({ rulesLockedAt: deps.clock.now() })
        .where(and(eq(jobPostings.id, jobId), isNull(jobPostings.rulesLockedAt)));
      const [job] = await tx
        .select({ configVersionId: jobPostings.currentConfigVersionId })
        .from(jobPostings)
        .where(eq(jobPostings.id, jobId));
      return job!.configVersionId!;
    },

    /** A published job that has opened, even if past its deadline: the caller reports "closed". */
    async getJobForApplication(
      slug: string,
      now: Date,
    ): Promise<{
      jobPostingId: string;
      configVersionId: string;
      closesAt: Date;
      titleBn: string;
      titleEn: string;
    } | null> {
      const [row] = await deps.db
        .select({
          jobPostingId: jobPostings.id,
          configVersionId: jobPostings.currentConfigVersionId,
          closesAt: jobPostings.closesAt,
          titleBn: jobPostings.titleBn,
          titleEn: jobPostings.titleEn,
        })
        .from(jobPostings)
        .where(
          and(eq(jobPostings.slug, slug), eq(jobPostings.status, 'published'), lte(jobPostings.opensAt, now)),
        );
      return row?.configVersionId ? { ...row, configVersionId: row.configVersionId } : null;
    },
  };
}

export type Jobs = ReturnType<typeof createJobs>;
