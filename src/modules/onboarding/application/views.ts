import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { isStaff, type SessionUser } from '@/modules/identity';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { LETTER_VERSION, letterParts, type LetterParts } from '../domain/letter';
import type { OfferStatus } from '../domain/offer';
import { offers } from '../infrastructure/schema';
import { letterInput, notFound, toView, type OfferView, type OnboardingDeps } from './drafting';

const uuid = z.uuid();
const VISIBLE = ['approved', 'accepted', 'declined', 'expired'] as const;

/** What a candidate may read (an employee too: the accepted letter stays readable after the role changes): their own offers once approved; a draft or withdrawn one does not exist for them. */
export function createViews(deps: OnboardingDeps) {
  const { pipeline } = deps;

  async function getForCandidate(
    user: SessionUser,
    offerId: string,
  ): Promise<Result<{ offer: OfferView; letter: LetterParts; letterVersion: string }>> {
    if (isStaff(user.role)) return err(new DomainError('forbidden', 'Not allowed for this role'));
    if (!uuid.safeParse(offerId).success) return notFound();
    const [o] = await deps.db.select().from(offers).where(eq(offers.id, offerId));
    if (!o || !(VISIBLE as readonly string[]).includes(o.status)) return notFound();
    if (!(await pipeline.getApplicationForUser(user.id, o.applicationId))) return notFound();
    const subject = await pipeline.getForAssessment(o.applicationId);
    const position = subject && (await deps.jobs.getPositionForJob(subject.jobPostingId));
    if (!subject || !position || !o.expiresAt) return err(new DomainError('not_found', 'Offer not found'));
    return ok({
      offer: toView(o),
      letter: letterParts(letterInput(o, subject.known.fullName, position), user.locale),
      letterVersion: o.letterVersion ?? LETTER_VERSION,
    });
  }

  async function myOffers(
    user: SessionUser,
  ): Promise<Result<{ offerId: string; applicationId: string; status: OfferStatus }[]>> {
    if (isStaff(user.role)) return err(new DomainError('forbidden', 'Not allowed for this role'));
    const mine = (await pipeline.getApplicationsForUser(user.id)).map((a) => a.id);
    if (mine.length === 0) return ok([]);
    const rows = await deps.db
      .select()
      .from(offers)
      .where(and(inArray(offers.applicationId, mine), inArray(offers.status, [...VISIBLE])))
      .orderBy(offers.createdAt);
    return ok(
      rows.map((r) => ({ offerId: r.id, applicationId: r.applicationId, status: r.status as OfferStatus })),
    );
  }

  return { getForCandidate, myOffers };
}
