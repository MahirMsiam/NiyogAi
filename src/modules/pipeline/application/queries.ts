import { and, asc, desc, eq, ne, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Jobs } from '@/modules/jobs';
import type { Db, Tx } from '@/shared/db/client';
import type { Locale } from '@/shared/kernel';
import { nextStepFor, type NextStep } from '../domain/application';
import { TERMINAL_STATUSES, type ApplicationStatus } from '../domain/status';
import { applications, candidates } from '../infrastructure/schema';
import { candidateCode } from './staff-queue';

export type MyApplication = {
  id: string;
  jobTitleBn: string;
  jobTitleEn: string;
  status: ApplicationStatus;
  statusChangedAt: Date;
  nextStep: NextStep;
};

/** What Level 1 screening needs. `known` is for redaction only (03 §C). */
export type ScreeningSubject = {
  applicationId: string;
  userId: string;
  status: ApplicationStatus;
  version: number;
  jobPostingId: string;
  configVersionId: string;
  cvFileId: string | null;
  locale: Locale;
  answers: {
    educationLevel: string;
    subject: string;
    passingYear: number;
    experienceYears: number;
    dateOfBirth: string | null;
  };
  known: { fullName: string; phone: string; university: string; district: string };
};

export type AssessmentSubject = Pick<
  ScreeningSubject,
  'applicationId' | 'userId' | 'status' | 'jobPostingId' | 'configVersionId' | 'locale' | 'known'
> & {
  /** When the assessment window opened; null if the candidate was never invited. */
  invitedAt: Date | null;
};

export type IdentifiedSubject = { candidateCode: string; fullName: string; phone: string; district: string };

const isUuid = (v: string) => z.uuid().safeParse(v).success;

const owned = (db: Db | Tx, userId: string, id?: string) =>
  db
    .select({
      id: applications.id,
      jobPostingId: applications.jobPostingId,
      status: applications.status,
      statusChangedAt: applications.statusChangedAt,
      cvFileId: applications.cvFileId,
    })
    .from(applications)
    .innerJoin(candidates, eq(candidates.id, applications.candidateId))
    .where(and(eq(candidates.userId, userId), id ? eq(applications.id, id) : undefined));

/** The application only if this user owns it, locked until the transaction ends. */
export async function ownedApplication(tx: Tx, userId: string, id: string) {
  if (!isUuid(id)) return null;
  const [row] = await owned(tx, userId, id).for('update');
  return row ?? null;
}

/** The current status, with the application locked until the transaction ends. */
export async function lockStatus(tx: Tx, applicationId: string): Promise<ApplicationStatus | null> {
  const [row] = await tx
    .select({ status: applications.status })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .for('update');
  return row?.status ?? null;
}

export function applicationQueries(deps: { db: Db; jobs: Pick<Jobs, 'getJobTitles'> }) {
  async function withTitles(rows: Awaited<ReturnType<typeof owned>>): Promise<MyApplication[]> {
    const titles = await deps.jobs.getJobTitles(rows.map((r) => r.jobPostingId));
    return rows.map((r) => ({
      id: r.id,
      jobTitleBn: titles.get(r.jobPostingId)!.titleBn,
      jobTitleEn: titles.get(r.jobPostingId)!.titleEn,
      status: r.status,
      statusChangedAt: r.statusChangedAt,
      nextStep: nextStepFor(r.status),
    }));
  }
  async function subject(applicationId: string) {
    const [row] = await deps.db
      .select({ a: applications, c: candidates })
      .from(applications)
      .innerJoin(candidates, eq(candidates.id, applications.candidateId))
      .where(eq(applications.id, applicationId));
    if (!row) return null;
    const { a, c } = row;
    const common = {
      applicationId: a.id,
      userId: c.userId,
      status: a.status,
      jobPostingId: a.jobPostingId,
      configVersionId: a.jobConfigVersionId,
      locale: c.preferredLocale as Locale,
      known: { fullName: c.fullName, phone: c.phone, university: c.university, district: c.district },
    };
    return { a, c, common };
  }
  return {
    lockStatus,
    /** Oldest first, IDs only: names come from `identifiedSubject` for the HR views. */
    async applicationsWithStatus(status: ApplicationStatus) {
      return deps.db
        .select({
          applicationId: applications.id,
          jobPostingId: applications.jobPostingId,
          statusChangedAt: applications.statusChangedAt,
        })
        .from(applications)
        .where(eq(applications.status, status))
        .orderBy(asc(applications.statusChangedAt), asc(applications.id));
    },
    /** The user's other non-terminal applications (one person, one hire). */
    async openApplicationIds(userId: string, exceptApplicationId: string): Promise<string[]> {
      const rows = await deps.db
        .select({ id: applications.id })
        .from(applications)
        .innerJoin(candidates, eq(candidates.id, applications.candidateId))
        .where(
          and(
            eq(candidates.userId, userId),
            ne(applications.id, exceptApplicationId),
            notInArray(applications.status, [...TERMINAL_STATUSES]),
          ),
        );
      return rows.map((r) => r.id);
    },
    /** null for a missing or malformed ID. Does not check ownership: compare `userId`. */
    async getForAssessment(applicationId: string): Promise<AssessmentSubject | null> {
      if (!isUuid(applicationId)) return null;
      const row = await subject(applicationId);
      return row && { ...row.common, invitedAt: row.a.assessmentInvitedAt };
    },
    /** null once the candidate's data has been deleted. For background jobs, not for requests. */
    async getForScreening(applicationId: string): Promise<ScreeningSubject | null> {
      const row = await subject(applicationId);
      if (!row) return null;
      const { a, c, common } = row;
      return {
        ...common,
        version: a.version,
        cvFileId: a.cvFileId,
        answers: {
          educationLevel: a.educationLevel,
          subject: a.subject,
          passingYear: a.passingYear,
          experienceYears: a.experienceYears,
          dateOfBirth: c.dateOfBirth,
        },
      };
    },
    /**
     * The one read that returns a candidate's identity to staff. The caller must have checked that
     * the viewer is on the slot's panel or HR, and that the application is `viva_scheduled` or later.
     */
    async identifiedSubject(applicationId: string): Promise<IdentifiedSubject | null> {
      if (!isUuid(applicationId)) return null;
      const row = await subject(applicationId);
      if (!row) return null;
      const { fullName, phone, district } = row.common.known;
      return { candidateCode: candidateCode(applicationId), fullName, phone, district };
    },
    getApplicationsForUser: async (userId: string) =>
      withTitles(await owned(deps.db, userId).orderBy(desc(applications.submittedAt))),
    /** null for a missing, malformed or someone else's ID, so they look the same to the caller. */
    async getApplicationForUser(userId: string, id: string) {
      if (!isUuid(id)) return null;
      const [mine] = await withTitles(await owned(deps.db, userId, id));
      return mine ?? null;
    },
  };
}
