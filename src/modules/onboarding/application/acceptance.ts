import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, type SessionUser } from '@/modules/identity';
import { ownedApplication, TERMINAL_STATUSES } from '@/modules/pipeline';
import { makeEvent } from '@/shared/jobs';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { LETTER_VERSION, letterSha256 } from '../domain/letter';
import { namesMatch } from '../domain/name';
import { isExpired } from '../domain/offer';
import { employees, offers } from '../infrastructure/schema';
import { conflict, letterInput, notFound, run, Undo, type OnboardingDeps } from './drafting';

const uuid = z.uuid();
const typedName = z.string().trim().min(1).max(200);

export function createAcceptance(deps: OnboardingDeps) {
  const { pipeline } = deps;

  /** Accept and decline share the locks: person, application, offer (the application is locked by `ownedApplication`). */
  async function lockOffer(tx: Parameters<Parameters<typeof run>[1]>[0], user: SessionUser, offerId: string) {
    const [peek] = await tx.select().from(offers).where(eq(offers.id, offerId));
    if (!peek || peek.status === 'draft' || peek.status === 'withdrawn') return null;
    // One accept per person at a time, so two offers cannot lock each other's applications.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('onboarding.accept'), hashtext(${user.id}))`);
    const app = await ownedApplication(tx, user.id, peek.applicationId);
    if (!app) return null;
    const [o] = await tx.select().from(offers).where(eq(offers.id, offerId)).for('update');
    return o ? { o, app } : null;
  }

  async function accept(
    user: SessionUser,
    i: { offerId: string; fullName: string; ip: string | null },
  ): Promise<Result<{ offerId: string; employeeId: string }>> {
    const role = requireRole(user, ['candidate']);
    if (!role.ok) return role;
    if (!uuid.safeParse(i.offerId).success) return notFound();
    const name = typedName.safeParse(i.fullName);
    if (!name.success) return err(new DomainError('validation_failed', 'Type your full name to accept'));
    const actor = { type: 'candidate' as const, id: user.id };
    return run(deps.db, async (tx) => {
      const locked = await lockOffer(tx, user, i.offerId);
      if (!locked) return notFound();
      const { o, app } = locked;
      if (o.status !== 'approved' || app.status !== 'offered')
        return conflict('This offer can no longer be accepted');
      if (!o.expiresAt || isExpired(deps.clock.now(), o.expiresAt))
        return conflict('This offer has expired', 'offer_expired');
      const [already] = await tx
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.userId, user.id));
      if (already) return conflict('You are already an employee', 'already_employee');
      const subject = await pipeline.getForAssessment(o.applicationId);
      const position = subject && (await deps.jobs.getPositionForJob(subject.jobPostingId));
      if (!subject || !position) return notFound('Position');
      if (!subject.known.fullName)
        return err(
          new DomainError('validation_failed', 'No name is on file to match', { reason: 'name_unavailable' }),
        );
      if (!namesMatch(name.data, subject.known.fullName))
        return err(
          new DomainError('validation_failed', 'The name does not match the name on your application', {
            reason: 'name_mismatch',
          }),
        );
      if (letterSha256(letterInput(o, subject.known.fullName, position)) !== o.letterSha256)
        return conflict('The letter changed after it was approved', 'letter_changed');

      // One person, one hire (D11): withdraw the other live applications, in id order.
      // Lock every one first, in id order, before any withdraw takes the audit lock: a row lock taken after
      // the audit lock can deadlock with a writer that holds the row and waits for the audit lock.
      const listed = (await pipeline.openApplicationIds(user.id, o.applicationId)).sort();
      const others: string[] = [];
      for (const id of listed) {
        const status = await pipeline.lockStatus(tx, id);
        if (status && !TERMINAL_STATUSES.includes(status)) others.push(id);
      }
      for (const id of others) {
        const moved = await pipeline.transitionInTx(tx, { applicationId: id, event: 'withdraw', actor });
        if (!moved.ok) throw new Undo(moved.error);
      }
      const now = deps.clock.now();
      await tx
        .update(offers)
        .set({
          status: 'accepted',
          acceptName: i.fullName,
          acceptedAt: now,
          acceptIp: i.ip,
          letterVersion: LETTER_VERSION,
          version: o.version + 1,
        })
        .where(eq(offers.id, o.id));
      const [emp] = await tx
        .insert(employees)
        .values({
          userId: user.id,
          applicationId: o.applicationId,
          offerId: o.id,
          positionTitle: position.titleEn,
          accessLevel: position.accessLevel,
          joiningDate: o.joiningDate,
          location: o.location,
          reportingManagerName: o.reportingManagerName,
          reportingManagerEmail: o.reportingManagerEmail,
        })
        .returning({ id: employees.id });
      await deps.audit.append(tx, {
        actor,
        action: 'offer.accepted',
        entityType: 'offer',
        entityId: o.id,
        data: { offerId: o.id, applicationId: o.applicationId },
      });
      const to = await deps.identity.getEmail(user.id);
      if (to)
        await deps.notify.enqueueEmail(tx, {
          to,
          template: 'onboarding_welcome',
          locale: subject.locale,
          data: {
            jobTitle: subject.locale === 'bn' ? position.titleBn : position.titleEn,
            joiningDate: o.joiningDate,
            location: o.location,
            managerName: o.reportingManagerName,
            managerEmail: o.reportingManagerEmail,
            portalUrl: `${deps.appUrl}/${subject.locale}/me/onboarding`,
          },
          idempotencyKey: `onboarding_welcome:${o.id}`,
        });
      await deps.publisher.publish(
        tx,
        makeEvent('OfferAccepted', actor, { offerId: o.id, applicationId: o.applicationId }, deps.clock),
      );
      await deps.publisher.publish(
        tx,
        makeEvent(
          'EmployeeCreated',
          actor,
          { employeeId: emp!.id, userId: user.id, accessLevel: position.accessLevel },
          deps.clock,
        ),
      );
      // Last: it appends its own audit entry.
      const moved = await pipeline.transitionInTx(tx, {
        applicationId: o.applicationId,
        event: 'accept_offer',
        actor,
      });
      if (!moved.ok) throw new Undo(moved.error);
      return ok({ offerId: o.id, employeeId: emp!.id });
    });
  }

  async function decline(user: SessionUser, i: { offerId: string }): Promise<Result<void>> {
    const role = requireRole(user, ['candidate']);
    if (!role.ok) return role;
    if (!uuid.safeParse(i.offerId).success) return notFound();
    const actor = { type: 'candidate' as const, id: user.id };
    return run(deps.db, async (tx) => {
      const locked = await lockOffer(tx, user, i.offerId);
      if (!locked) return notFound();
      const { o, app } = locked;
      if (o.status !== 'approved' || app.status !== 'offered')
        return conflict('This offer can no longer be declined');
      if (!o.expiresAt || isExpired(deps.clock.now(), o.expiresAt))
        return conflict('This offer has expired', 'offer_expired');
      await tx
        .update(offers)
        .set({ status: 'declined', closedAt: deps.clock.now(), closedBy: user.id, version: o.version + 1 })
        .where(eq(offers.id, o.id));
      await deps.audit.append(tx, {
        actor,
        action: 'offer.declined',
        entityType: 'offer',
        entityId: o.id,
        data: { offerId: o.id, applicationId: o.applicationId },
      });
      await deps.publisher.publish(
        tx,
        makeEvent('OfferDeclined', actor, { offerId: o.id, applicationId: o.applicationId }, deps.clock),
      );
      const moved = await pipeline.transitionInTx(tx, {
        applicationId: o.applicationId,
        event: 'decline_offer',
        actor,
      });
      if (!moved.ok) throw new Undo(moved.error);
      return ok(undefined);
    });
  }

  return { accept, decline };
}
