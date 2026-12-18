import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import { candidateCode } from '@/modules/pipeline';
import { withTx, type Tx } from '@/shared/db/client';
import { makeEvent } from '@/shared/jobs';
import { DomainError, err, ok, type Actor, type Result } from '@/shared/kernel';
import { accommodations } from '../infrastructure/schema';
import type { AssessmentDeps } from './attempts';

export type AccommodationStatus = 'pending' | 'approved' | 'rejected';
/** Blind: a code, never a name. The note is the candidate's own words. */
export type AccommodationItem = {
  id: string;
  applicationId: string;
  candidateCode: string;
  jobTitleBn: string;
  jobTitleEn: string;
  note: string;
  status: AccommodationStatus;
  requestedAt: Date;
};

const REVIEWERS = ['hr_recruiter', 'hr_admin'] as const;
const DAY_MS = 86_400_000;
/** D3: HR's answer always leaves the candidate at least this long. */
export const MIN_EXTENSION_MS = 48 * 3_600_000;
const MAX_NOTE = 1000;
const OPEN = ['assessment_invited', 'assessment_in_progress'];
const notFound = () => new DomainError('not_found', 'Accommodation not found');
const conflict = (m: string) => new DomainError('conflict', m);
const isUuid = (v: string) => z.uuid().safeParse(v).success;

export function accommodationsService(deps: AssessmentDeps) {
  async function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<Result<T>> {
    try {
      return ok(await withTx(deps.db, fn));
    } catch (e) {
      if (e instanceof DomainError) return err(e);
      throw e;
    }
  }

  function staffOnly(user: SessionUser): Result<SessionUser> {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, REVIEWERS) : staff;
  }

  /** The candidate asks to answer stage 3 in writing. A second request returns the first. */
  async function request(
    user: { id: string },
    applicationId: string,
    note: string,
  ): Promise<Result<{ id: string; status: AccommodationStatus }>> {
    const text = note.trim();
    if (text.length < 1 || text.length > MAX_NOTE)
      return err(new DomainError('validation_failed', `Write 1 to ${MAX_NOTE} characters`));
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (!app || app.userId !== user.id) return err(notFound());
    if (!app.invitedAt) return err(conflict('You have not been invited to the assessment'));
    const rules = await deps.jobs.getConfigVersion(app.configVersionId);
    if (!rules) throw new Error('The job rules are missing');
    const closes = new Date(app.invitedAt.getTime() + rules.assessmentWindowDays * DAY_MS);
    const actor: Actor = { type: 'candidate', id: user.id };

    return inTx(async (tx) => {
      // The application lock makes two requests take turns.
      const status = await deps.pipeline.lockStatus(tx, applicationId);
      const [existing] = await tx
        .select()
        .from(accommodations)
        .where(eq(accommodations.applicationId, applicationId));
      if (existing) return { id: existing.id, status: existing.status };
      if (!status || !OPEN.includes(status) || deps.clock.now() >= closes)
        throw conflict('The assessment is not open');
      const [row] = await tx
        .insert(accommodations)
        .values({ applicationId, note: text, requestedAt: deps.clock.now() })
        .returning();
      await deps.audit.append(tx, {
        actor,
        action: 'accommodation.requested',
        entityType: 'application',
        entityId: applicationId,
        data: { accommodationId: row!.id },
      });
      return { id: row!.id, status: row!.status };
    });
  }

  /** The candidate's own request, or null. */
  async function statusFor(user: { id: string }, applicationId: string) {
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (!app || app.userId !== user.id) return err(notFound());
    const [row] = await deps.db
      .select({ status: accommodations.status })
      .from(accommodations)
      .where(eq(accommodations.applicationId, applicationId));
    return ok(row?.status ?? null);
  }

  async function decide(
    staff: SessionUser,
    id: string,
    cmd: { approve: boolean; reason: string },
  ): Promise<Result<{ status: AccommodationStatus; extendedUntil: Date }>> {
    const allowed = staffOnly(staff);
    if (!allowed.ok) return allowed;
    if (!isUuid(id)) return err(notFound());
    const reason = cmd.reason.trim();
    if (reason.length < 10)
      return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));
    const [found] = await deps.db.select().from(accommodations).where(eq(accommodations.id, id));
    if (!found) return err(notFound());
    const app = await deps.pipeline.getForAssessment(found.applicationId);
    if (!app?.invitedAt) return err(conflict('The assessment is not open'));
    const rules = await deps.jobs.getConfigVersion(app.configVersionId);
    if (!rules) throw new Error('The job rules are missing');
    const base = app.invitedAt.getTime() + rules.assessmentWindowDays * DAY_MS;
    const actor: Actor = { type: 'human', id: staff.id };

    return inTx(async (tx) => {
      const status = await deps.pipeline.lockStatus(tx, found.applicationId);
      const [row] = await tx.select().from(accommodations).where(eq(accommodations.id, id)).for('update');
      if (!row || row.status !== 'pending') throw conflict('This request was already decided');
      if (!status || !OPEN.includes(status)) throw conflict('The assessment is not open');
      const now = deps.clock.now();
      const extendedUntil = new Date(Math.max(base, now.getTime()) + MIN_EXTENSION_MS);
      const next: AccommodationStatus = cmd.approve ? 'approved' : 'rejected';
      await tx
        .update(accommodations)
        .set({ status: next, decidedBy: staff.id, decidedAt: now, reason, extendedUntil })
        .where(and(eq(accommodations.id, id), eq(accommodations.status, 'pending')));
      // The first close timer was ignored while the request waited; this one closes the window.
      await deps.publisher.publish(
        tx,
        makeEvent('AssessmentWindowClosed', actor, { applicationId: found.applicationId }, deps.clock),
        { startAfter: extendedUntil },
      );
      await deps.audit.append(tx, {
        actor,
        action: 'accommodation.decided',
        entityType: 'application',
        entityId: found.applicationId,
        data: { accommodationId: id, status: next, extendedUntil: extendedUntil.toISOString() },
      });
      return { status: next, extendedUntil };
    });
  }

  async function toItems(rows: (typeof accommodations.$inferSelect)[]): Promise<AccommodationItem[]> {
    const items: AccommodationItem[] = [];
    for (const r of rows) {
      const app = await deps.pipeline.getForAssessment(r.applicationId);
      const job = app && (await deps.jobs.getJobSchedule(app.jobPostingId));
      items.push({
        id: r.id,
        applicationId: r.applicationId,
        candidateCode: candidateCode(r.applicationId),
        jobTitleBn: job?.titleBn ?? '',
        jobTitleEn: job?.titleEn ?? '',
        note: r.note,
        status: r.status,
        requestedAt: r.requestedAt,
      });
    }
    return items;
  }

  async function listPending(staff: SessionUser): Promise<Result<AccommodationItem[]>> {
    const allowed = staffOnly(staff);
    if (!allowed.ok) return allowed;
    const rows = await deps.db
      .select()
      .from(accommodations)
      .where(eq(accommodations.status, 'pending'))
      .orderBy(asc(accommodations.requestedAt), asc(accommodations.id))
      .limit(100);
    return ok(await toItems(rows));
  }

  async function getOne(staff: SessionUser, id: string): Promise<Result<AccommodationItem>> {
    const allowed = staffOnly(staff);
    if (!allowed.ok) return allowed;
    if (!isUuid(id)) return err(notFound());
    const rows = await deps.db.select().from(accommodations).where(eq(accommodations.id, id));
    return rows.length ? ok((await toItems(rows))[0]!) : err(notFound());
  }

  return { request, statusFor, decide, listPending, get: getOne };
}
