import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Jobs } from '@/modules/jobs';
import type { Db, Tx } from '@/shared/db/client';
import type { Locale } from '@/shared/kernel';
import { nextStepFor, type NextStep } from '../domain/application';
import type { ApplicationStatus } from '../domain/status';
import { applications, candidates } from '../infrastructure/schema';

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
  return {
    /** null once the candidate's data has been deleted. For background jobs, not for requests. */
    async getForScreening(applicationId: string): Promise<ScreeningSubject | null> {
      const [row] = await deps.db
        .select({ a: applications, c: candidates })
        .from(applications)
        .innerJoin(candidates, eq(candidates.id, applications.candidateId))
        .where(eq(applications.id, applicationId));
      if (!row) return null;
      const { a, c } = row;
      return {
        applicationId: a.id,
        userId: c.userId,
        status: a.status,
        version: a.version,
        jobPostingId: a.jobPostingId,
        configVersionId: a.jobConfigVersionId,
        cvFileId: a.cvFileId,
        locale: c.preferredLocale as Locale,
        answers: {
          educationLevel: a.educationLevel,
          subject: a.subject,
          passingYear: a.passingYear,
          experienceYears: a.experienceYears,
          dateOfBirth: c.dateOfBirth,
        },
        known: {
          fullName: c.fullName,
          phone: c.phone,
          university: c.university,
          district: c.district,
        },
      };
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
