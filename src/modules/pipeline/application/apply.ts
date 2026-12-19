import { and, eq } from 'drizzle-orm';
import { requireRole, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db } from '@/shared/db/client';
import { makeEvent, type EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import type { FileStore } from '@/shared/storage';
import { decideTransition } from '../domain/transitions';
import { applications, candidates } from '../infrastructure/schema';
import { checkCv, type CvUpload } from './cv';
import { applicationForm } from './form';
import { ownedApplication } from './queries';
import { transitionInTx, type TransitionResult } from './transition';
import { NO_GUARDS } from './guards';

export type Applicant = Pick<SessionUser, 'id' | 'email' | 'role'>;

export type ApplyDeps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getJobForApplication' | 'lockRules'>;
  files: FileStore;
};

export type ApplyCommand = {
  user: Applicant;
  jobSlug: string;
  /** Untrusted: validated here. */
  form: unknown;
  cv: CvUpload;
  now: Date;
};

const candidateOnly = (u: Applicant) => requireRole(u as SessionUser, ['candidate']);

export const applyToJob =
  (deps: ApplyDeps) =>
  async (cmd: ApplyCommand): Promise<Result<{ applicationId: string; created: boolean }>> => {
    const allowed = candidateOnly(cmd.user);
    if (!allowed.ok) return allowed;
    const parsed = applicationForm(cmd.now).safeParse(cmd.form);
    if (!parsed.success) {
      const errors = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return err(new DomainError('validation_failed', 'Invalid application', { errors }));
    }
    const form = parsed.data;
    const job = await deps.jobs.getJobForApplication(cmd.jobSlug, cmd.now);
    if (!job) return err(new DomainError('not_found', 'Job not found'));
    if (cmd.now >= job.closesAt)
      return err(new DomainError('validation_failed', 'Applications have closed', { reason: 'closed' }));
    const cv = await checkCv(cmd.cv);
    if (!cv.ok) return cv;

    return withTx(deps.db, async (tx) => {
      // Re-read under the lock: the version seen above may have been replaced since.
      const configVersionId = await deps.jobs.lockRules(tx, job.jobPostingId);
      const person = {
        fullName: form.fullName,
        phone: form.phone,
        district: form.district,
        gender: form.gender ?? null,
        university: form.university,
        dateOfBirth: form.dateOfBirth ?? null,
        preferredLocale: form.preferredLocale,
      };
      const [candidate] = await tx
        .insert(candidates)
        .values({ userId: cmd.user.id, ...person })
        .onConflictDoUpdate({ target: candidates.userId, set: person })
        .returning({ id: candidates.id });
      const [app] = await tx
        .insert(applications)
        .values({
          candidateId: candidate!.id,
          jobPostingId: job.jobPostingId,
          jobConfigVersionId: configVersionId,
          educationLevel: form.educationLevel,
          subject: form.subject,
          passingYear: form.passingYear,
          experienceYears: form.experienceYears,
          consentVersion: form.consentVersion,
          // The same instant the deadline was checked against.
          consentedAt: cmd.now,
          submittedAt: cmd.now,
          statusChangedAt: cmd.now,
        })
        .onConflictDoNothing({ target: [applications.candidateId, applications.jobPostingId] })
        .returning({ id: applications.id });
      if (!app) {
        const [existing] = await tx
          .select({ id: applications.id })
          .from(applications)
          .where(
            and(eq(applications.candidateId, candidate!.id), eq(applications.jobPostingId, job.jobPostingId)),
          );
        return ok({ applicationId: existing!.id, created: false });
      }

      const { fileId } = await deps.files.put(tx, {
        ownerModule: 'pipeline',
        bytes: cmd.cv.bytes,
        mime: cv.value.mime,
      });
      await tx.update(applications).set({ cvFileId: fileId }).where(eq(applications.id, app.id));
      await deps.notify.enqueueEmail(tx, {
        to: cmd.user.email,
        template: 'application_received',
        locale: form.preferredLocale,
        data: { jobTitle: form.preferredLocale === 'bn' ? job.titleBn : job.titleEn },
        idempotencyKey: `application_received:${app.id}`,
      });
      const actor = { type: 'candidate' as const, id: cmd.user.id };
      await deps.publisher.publish(
        tx,
        makeEvent('ApplicationSubmitted', actor, { applicationId: app.id }, deps.clock),
      );
      // Last: the audit writer holds a global lock until commit.
      await deps.audit.append(tx, {
        actor,
        action: 'application.submitted',
        entityType: 'application',
        entityId: app.id,
        data: { jobPostingId: job.jobPostingId, consentVersion: form.consentVersion },
      });
      return ok({ applicationId: app.id, created: true });
    });
  };

export const reuploadCv =
  (deps: ApplyDeps) =>
  async (cmd: { user: Applicant; applicationId: string; cv: CvUpload }): Promise<TransitionResult> => {
    const permitted = candidateOnly(cmd.user);
    if (!permitted.ok) return permitted;
    const cv = await checkCv(cmd.cv);
    if (!cv.ok) return cv;
    const actor = { type: 'candidate' as const, id: cmd.user.id };
    return withTx(deps.db, async (tx) => {
      const app = await ownedApplication(tx, cmd.user.id, cmd.applicationId);
      if (!app) return err(new DomainError('not_found', 'Application not found'));
      // Check before writing: returning an error still commits the transaction.
      const allowed = decideTransition(app.status, 'cv_reuploaded', actor);
      if (!allowed.ok) return allowed;
      const { fileId } = await deps.files.put(tx, {
        ownerModule: 'pipeline',
        bytes: cmd.cv.bytes,
        mime: cv.value.mime,
      });
      await tx.update(applications).set({ cvFileId: fileId }).where(eq(applications.id, cmd.applicationId));
      if (app.cvFileId) await deps.files.delete(tx, app.cvFileId);
      return transitionInTx({ ...deps, guards: NO_GUARDS }, tx, {
        applicationId: cmd.applicationId,
        event: 'cv_reuploaded',
        actor,
      });
    });
  };
