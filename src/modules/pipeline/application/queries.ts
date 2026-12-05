import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Jobs } from '@/modules/jobs';
import type { Db, Tx } from '@/shared/db/client';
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
