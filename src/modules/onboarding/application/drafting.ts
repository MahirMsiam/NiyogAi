import { and, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { Jobs } from '@/modules/jobs';
import { requireRole, requireStaff, type Identity, type SessionUser } from '@/modules/identity';
import type { Notify } from '@/modules/notify';
import type { Pipeline } from '@/modules/pipeline';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import type { FileStore } from '@/shared/storage';
import { makeEvent, type EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Clock, type Result } from '@/shared/kernel';
import { expiresAt as expiryOf, salaryInBand, type OfferStatus } from '../domain/offer';
import { LETTER_VERSION, letterSha256, type LetterInput } from '../domain/letter';
import { offers } from '../infrastructure/schema';
import type { DocumentVerifier } from './verifier-port';

export type OnboardingDeps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getPositionForJob' | 'getConfigVersion' | 'getJobTitles'>;
  identity: Pick<Identity, 'getEmail' | 'getRoles' | 'emailsWithRole'>;
  pipeline: Pipeline;
  appUrl: string;
  files: FileStore;
  /** Base64 of 32 bytes: encrypts the NID number and scan. */
  dataEncryptionKey: string;
  verifier: DocumentVerifier;
};

export type OfferView = {
  id: string;
  applicationId: string;
  version: number;
  status: OfferStatus;
  salary: number;
  joiningDate: string;
  location: string;
  reportingManagerName: string;
  reportingManagerEmail: string;
  expiresAt: Date | null;
  acceptedAt: Date | null;
};
export type StaffOfferRow = OfferView & { candidateCode: string; fullName: string; draftedBy: string };

type Row = typeof offers.$inferSelect;
export const toView = (r: Row): OfferView => ({
  id: r.id,
  applicationId: r.applicationId,
  version: r.version,
  status: r.status as OfferStatus,
  salary: r.salary,
  joiningDate: r.joiningDate,
  location: r.location,
  reportingManagerName: r.reportingManagerName,
  reportingManagerEmail: r.reportingManagerEmail,
  expiresAt: r.expiresAt,
  acceptedAt: r.acceptedAt,
});

export const HR = ['hr_recruiter', 'hr_admin'] as const;
export const notFound = (what = 'Offer') => err(new DomainError('not_found', `${what} not found`));
export const conflict = (m: string, reason?: string) =>
  err(new DomainError('conflict', m, reason ? { reason } : undefined));

/** Thrown inside a transaction to undo every write; a returned `err` would commit them. */
export class Undo extends Error {
  constructor(readonly error: DomainError) {
    super(error.message);
  }
}

/** Runs a transaction; an `Undo` becomes its `err`, and a unique-index clash on the open offer a `conflict`. */
export async function run<T>(db: Db, fn: (tx: Tx) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await withTx(db, fn);
  } catch (e) {
    if (e instanceof Undo) return err(e.error);
    const pg = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
    if ((pg.code ?? pg.cause?.code) === '23505')
      return (pg.constraint ?? pg.cause?.constraint) === 'employees_user_uq'
        ? conflict('This person is already an employee', 'already_employee')
        : conflict('This application already has an offer');
    throw e;
  }
}

/** What the letter shows, from the stored offer and the candidate's and position's current details. */
export const letterInput = (
  o: Pick<
    Row,
    'salary' | 'joiningDate' | 'location' | 'reportingManagerName' | 'reportingManagerEmail' | 'expiresAt'
  >,
  candidateName: string,
  position: { titleBn: string; titleEn: string },
): LetterInput => ({
  candidateName,
  positionTitleBn: position.titleBn,
  positionTitleEn: position.titleEn,
  salary: o.salary,
  joiningDate: o.joiningDate,
  location: o.location,
  reportingManagerName: o.reportingManagerName,
  reportingManagerEmail: o.reportingManagerEmail,
  expiresAt: o.expiresAt!,
});

/** Asia/Dhaka is UTC+6 with no DST; no Intl, so the date never depends on ICU data. */
export const dhakaDate = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  });
const draftInput = z.object({
  salary: z.number().int().positive(),
  joiningDate: isoDate,
  location: z.string().trim().min(1).max(200),
  reportingManagerName: z.string().trim().min(1).max(200),
  reportingManagerEmail: z.string().trim().max(254).pipe(z.email()),
});

const uuid = z.uuid();
const auditActor = (user: SessionUser) => ({ type: 'human' as const, id: user.id });

export function createDrafting(deps: OnboardingDeps) {
  const { pipeline } = deps;

  /** The application's subject and position, or the refusal. */
  async function terms(applicationId: string) {
    const subject = await pipeline.getForAssessment(applicationId);
    const position = subject && (await deps.jobs.getPositionForJob(subject.jobPostingId));
    return subject && position ? { subject, position } : null;
  }

  async function draft(
    user: SessionUser,
    i: { applicationId: string; [k: string]: unknown },
  ): Promise<Result<OfferView>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    if (!uuid.safeParse(i.applicationId).success) return notFound('Application');
    const parsed = draftInput.safeParse(i);
    if (!parsed.success)
      return err(
        new DomainError('validation_failed', 'Check the offer details', {
          issues: parsed.error.issues.map((x) => x.path.join('.')),
        }),
      );
    const v = parsed.data;
    if (v.joiningDate <= dhakaDate(deps.clock.now()))
      return err(new DomainError('validation_failed', 'The joining date must be after today'));
    return run(deps.db, async (tx) => {
      // Lock order: application, then offer.
      const status = await pipeline.lockStatus(tx, i.applicationId);
      if (!status) return notFound('Application');
      if (status !== 'selected') return conflict('Only a selected application can get an offer');
      const found = await terms(i.applicationId);
      if (!found) return notFound('Position');
      if (!salaryInBand(v.salary, found.position))
        return err(new DomainError('validation_failed', 'The salary is outside the position band'));
      const [open] = await tx
        .select({ id: offers.id })
        .from(offers)
        .where(and(eq(offers.applicationId, i.applicationId), ne(offers.status, 'withdrawn')));
      if (open) return conflict('This application already has an offer');
      const [row] = await tx
        .insert(offers)
        .values({ applicationId: i.applicationId, ...v, draftedBy: user.id })
        .returning();
      await deps.audit.append(tx, {
        actor: auditActor(user),
        action: 'offer.drafted',
        entityType: 'offer',
        entityId: row!.id,
        data: { offerId: row!.id, applicationId: i.applicationId },
      });
      return ok(toView(row!));
    });
  }

  async function approve(
    user: SessionUser,
    i: { offerId: string; expectedVersion: number },
  ): Promise<Result<OfferView>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, ['hr_admin']);
    if (!role.ok) return role;
    if (!uuid.safeParse(i.offerId).success) return notFound();
    return run(deps.db, async (tx) => {
      const [peek] = await tx.select().from(offers).where(eq(offers.id, i.offerId));
      if (!peek) return notFound();
      const status = await pipeline.lockStatus(tx, peek.applicationId);
      const [o] = await tx.select().from(offers).where(eq(offers.id, i.offerId)).for('update');
      if (!o || !status) return notFound();
      if (o.status !== 'draft') return conflict('This offer is not a draft');
      if (o.draftedBy === user.id)
        return err(
          new DomainError('forbidden', 'The drafter cannot approve their own offer', {
            reason: 'self_approval',
          }),
        );
      if (o.version !== i.expectedVersion)
        return err(new DomainError('conflict_version', 'The offer changed; reload and try again'));
      if (status !== 'selected') return conflict('Only a selected application can get an offer');
      const found = await terms(o.applicationId);
      if (!found) return notFound('Position');
      const { subject, position } = found;
      if (!salaryInBand(o.salary, position))
        return err(new DomainError('validation_failed', 'The salary is outside the position band'));
      if (o.joiningDate <= dhakaDate(deps.clock.now()))
        return err(
          new DomainError('validation_failed', 'The joining date must be after today', {
            reason: 'joining_date_passed',
          }),
        );
      if (!subject.known.fullName)
        return err(
          new DomainError('validation_failed', 'The candidate name is unavailable', {
            reason: 'name_unavailable',
          }),
        );
      const rules = await deps.jobs.getConfigVersion(subject.configVersionId);
      if (!rules) throw new Error('The job rules are missing');
      const now = deps.clock.now();
      const expiresAt = expiryOf(now, rules.offerExpiryDays);
      const [row] = await tx
        .update(offers)
        .set({
          status: 'approved',
          approvedBy: user.id,
          approvedAt: now,
          expiresAt,
          letterVersion: LETTER_VERSION,
          letterSha256: letterSha256(letterInput({ ...o, expiresAt }, subject.known.fullName, position)),
          version: o.version + 1,
        })
        .where(eq(offers.id, o.id))
        .returning();
      await deps.audit.append(tx, {
        actor: auditActor(user),
        action: 'offer.approved',
        entityType: 'offer',
        entityId: o.id,
        data: { offerId: o.id, applicationId: o.applicationId },
      });
      const to = await deps.identity.getEmail(subject.userId);
      const titles = await deps.jobs.getJobTitles([subject.jobPostingId]);
      const title = titles.get(subject.jobPostingId);
      if (to && title)
        await deps.notify.enqueueEmail(tx, {
          to,
          template: 'offer_ready',
          locale: subject.locale,
          data: {
            jobTitle: subject.locale === 'bn' ? title.titleBn : title.titleEn,
            expiresAt: dhakaDate(expiresAt),
            portalUrl: `${deps.appUrl}/${subject.locale}/me/offers/${o.id}`,
          },
          idempotencyKey: `offer_ready:${o.id}`,
        });
      const payload = { offerId: o.id, applicationId: o.applicationId };
      await deps.publisher.publish(tx, makeEvent('OfferApproved', auditActor(user), payload, deps.clock));
      await deps.publisher.publish(
        tx,
        makeEvent('OfferExpiryDue', SYSTEM, { ...payload, expiresAt: expiresAt.toISOString() }, deps.clock),
        { startAfter: expiresAt },
      );
      // Last: it appends its own audit entry.
      const moved = await pipeline.transitionInTx(tx, {
        applicationId: o.applicationId,
        event: 'send_offer',
        actor: SYSTEM,
      });
      if (!moved.ok) throw new Undo(moved.error);
      return ok(toView(row!));
    });
  }

  async function withdraw(
    user: SessionUser,
    i: { offerId: string; reason: string },
  ): Promise<Result<OfferView>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    if (!uuid.safeParse(i.offerId).success) return notFound();
    const reason = (i.reason ?? '').trim();
    return run(deps.db, async (tx) => {
      const [peek] = await tx.select().from(offers).where(eq(offers.id, i.offerId));
      if (!peek) return notFound();
      const status = await pipeline.lockStatus(tx, peek.applicationId);
      const [o] = await tx.select().from(offers).where(eq(offers.id, i.offerId)).for('update');
      if (!o || !status) return notFound();
      const isAdmin = user.role === 'hr_admin';
      if (o.status === 'draft') {
        if (!isAdmin && o.draftedBy !== user.id)
          return err(new DomainError('forbidden', 'Only the drafter or an hr_admin withdraws a draft'));
      } else if (o.status === 'approved') {
        if (!isAdmin)
          return err(new DomainError('forbidden', 'Only an hr_admin withdraws an approved offer'));
        if (reason.length < 10)
          return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));
        if (status !== 'offered') return conflict('The application is not in the offered state');
      } else return conflict('This offer can no longer be withdrawn');
      const now = deps.clock.now();
      const [row] = await tx
        .update(offers)
        .set({
          status: 'withdrawn',
          closedAt: now,
          closedBy: user.id,
          closedReason: reason || null,
          version: o.version + 1,
        })
        .where(eq(offers.id, o.id))
        .returning();
      await deps.audit.append(tx, {
        actor: auditActor(user),
        action: 'offer.withdrawn',
        entityType: 'offer',
        entityId: o.id,
        data: { offerId: o.id, applicationId: o.applicationId },
      });
      if (o.status === 'approved') {
        const subject = await pipeline.getForAssessment(o.applicationId);
        const to = subject && (await deps.identity.getEmail(subject.userId));
        const title =
          subject && (await deps.jobs.getJobTitles([subject.jobPostingId])).get(subject.jobPostingId);
        if (subject && to && title)
          await deps.notify.enqueueEmail(tx, {
            to,
            template: 'offer_withdrawn',
            locale: subject.locale,
            data: {
              jobTitle: subject.locale === 'bn' ? title.titleBn : title.titleEn,
              portalUrl: `${deps.appUrl}/${subject.locale}/me/applications`,
            },
            idempotencyKey: `offer_withdrawn:${o.id}`,
          });
        // Last. The reason goes only to the transition's check, never into a decision row, audit data or event.
        const moved = await pipeline.transitionInTx(tx, {
          applicationId: o.applicationId,
          event: 'withdraw_offer',
          actor: auditActor(user),
          reason,
        });
        if (!moved.ok) throw new Undo(moved.error);
      }
      return ok(toView(row!));
    });
  }

  async function list(user: SessionUser) {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    const open = await deps.db
      .select()
      .from(offers)
      .where(inArray(offers.status, ['draft', 'approved']))
      .orderBy(offers.createdAt);
    const all = await deps.db
      .select({ applicationId: offers.applicationId })
      .from(offers)
      .where(ne(offers.status, 'withdrawn'));
    const hasOffer = new Set(all.map((r) => r.applicationId));
    const selected = (await pipeline.applicationsWithStatus('selected')).filter(
      (a) => !hasOffer.has(a.applicationId),
    );
    const who = async (applicationId: string, jobPostingId: string) => {
      const [id, titles] = await Promise.all([
        pipeline.identifiedSubject(applicationId),
        deps.jobs.getJobTitles([jobPostingId]),
      ]);
      const t = titles.get(jobPostingId);
      return {
        applicationId,
        candidateCode: id?.candidateCode ?? '',
        fullName: id?.fullName ?? '',
        jobTitleEn: t?.titleEn ?? '',
        jobTitleBn: t?.titleBn ?? '',
      };
    };
    const rowOf = async (r: Row): Promise<StaffOfferRow> => {
      const s = await pipeline.getForAssessment(r.applicationId);
      const w = await who(r.applicationId, s?.jobPostingId ?? '');
      return { ...toView(r), candidateCode: w.candidateCode, fullName: w.fullName, draftedBy: r.draftedBy };
    };
    return ok({
      waitingForDraft: await Promise.all(selected.map((a) => who(a.applicationId, a.jobPostingId))),
      waitingForApproval: await Promise.all(open.filter((r) => r.status === 'draft').map(rowOf)),
      approved: await Promise.all(open.filter((r) => r.status === 'approved').map(rowOf)),
    });
  }

  return { draft, approve, withdraw, list };
}
export type Drafting = ReturnType<typeof createDrafting>;
