import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '@/shared/db/client';
import type { DomainEvent, JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { isExpired } from '../domain/offer';
import { offers } from '../infrastructure/schema';
import type { OnboardingDeps } from './drafting';

const expiryPayload = z.object({ offerId: z.uuid(), applicationId: z.uuid(), expiresAt: z.string() });

/** The delayed `OfferExpiryDue` job and the application-withdrawn clean-up. */
export function registerOfferHandlers(runtime: JobsRuntime, deps: OnboardingDeps): void {
  const { pipeline } = deps;

  async function expire(event: DomainEvent, tx: Tx): Promise<void> {
    const p = expiryPayload.parse(event.payload);
    // Lock order: application, then offer.
    const status = await pipeline.lockStatus(tx, p.applicationId);
    const [o] = await tx.select().from(offers).where(eq(offers.id, p.offerId)).for('update');
    // Accepted, declined, withdrawn, or a later offer's job: nothing to expire. The payload time ties the job to this offer's term.
    if (!o || status !== 'offered' || o.status !== 'approved' || o.applicationId !== p.applicationId) return;
    if (!o.expiresAt || o.expiresAt.toISOString() !== p.expiresAt) return;
    // A clock skew must not drop the expiry silently: throw so pg-boss retries.
    if (!isExpired(deps.clock.now(), o.expiresAt)) throw new Error('The offer expiry job fired early');
    const now = deps.clock.now();
    await tx
      .update(offers)
      .set({ status: 'expired', closedAt: now, version: o.version + 1 })
      .where(eq(offers.id, o.id));
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'offer.expired',
      entityType: 'offer',
      entityId: o.id,
      data: { offerId: o.id, applicationId: o.applicationId },
    });
    const subject = await pipeline.getForAssessment(o.applicationId);
    const to = subject && (await deps.identity.getEmail(subject.userId));
    const title = subject && (await deps.jobs.getJobTitles([subject.jobPostingId])).get(subject.jobPostingId);
    if (subject && to && title)
      await deps.notify.enqueueEmail(tx, {
        to,
        template: 'offer_expired',
        locale: subject.locale,
        data: {
          jobTitle: subject.locale === 'bn' ? title.titleBn : title.titleEn,
          portalUrl: `${deps.appUrl}/${subject.locale}/me/applications`,
        },
        idempotencyKey: `offer_expired:${o.id}`,
      });
    const moved = await pipeline.transitionInTx(tx, {
      applicationId: o.applicationId,
      event: 'decline_offer',
      actor: SYSTEM,
    });
    if (!moved.ok) throw moved.error;
  }

  /** A candidate who withdraws leaves no live offer behind. No transition: the application is already withdrawn. */
  async function closeOnWithdrawal(event: DomainEvent, tx: Tx): Promise<void> {
    const p = event.payload as { applicationId: string; to: string };
    if (p.to !== 'withdrawn') return;
    await pipeline.lockStatus(tx, p.applicationId);
    const closed = await tx
      .update(offers)
      .set({
        status: 'withdrawn',
        closedAt: deps.clock.now(),
        closedBy: null,
        closedReason: 'application_withdrawn',
      })
      .where(and(eq(offers.applicationId, p.applicationId), inArray(offers.status, ['draft', 'approved'])))
      .returning({ id: offers.id });
    for (const r of closed)
      await deps.audit.append(tx, {
        actor: SYSTEM,
        action: 'offer.withdrawn',
        entityType: 'offer',
        entityId: r.id,
        data: { offerId: r.id, applicationId: p.applicationId },
      });
  }

  runtime.registerHandler('onboarding.expiry', 'OfferExpiryDue', expire);
  runtime.registerHandler('onboarding.application_withdrawn', 'ApplicationTransitioned', closeOnWithdrawal);
}
