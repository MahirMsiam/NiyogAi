import { and, desc, eq, ne } from 'drizzle-orm';
import type { Identity } from '@/modules/identity';
import { ownedApplication, type GuardRegistry, type TransitionGuard } from '@/modules/pipeline';
import type { Tx } from '@/shared/db/client';
import { DomainError, err, ok, type Clock } from '@/shared/kernel';
import { isExpired } from '../domain/offer';
import { offers } from '../infrastructure/schema';

type Deps = { clock: Clock; identity: Pick<Identity, 'getRoles'> };
type Ctx = Parameters<TransitionGuard>[1];

const refuse = (message: string, reason: string) => err(new DomainError('forbidden', message, { reason }));

/** The one offer that is not withdrawn (the unique index allows at most one). */
async function openOffer(tx: Tx, applicationId: string) {
  const [row] = await tx
    .select()
    .from(offers)
    .where(and(eq(offers.applicationId, applicationId), ne(offers.status, 'withdrawn')));
  return row ?? null;
}

/**
 * Each guard runs inside the transition's transaction, after the application row is locked. The services
 * hold the offer lock (lock order: application, then offer), so the guards take none of their own.
 */
export function registerGuards(registry: GuardRegistry, deps: Deps): void {
  const sendOffer: TransitionGuard = async (tx, ctx) => {
    if (ctx.actor.type !== 'system') return refuse('Only the system sends an approved offer', 'wrong_actor');
    const o = await openOffer(tx, ctx.applicationId);
    if (!o) return refuse('There is no offer for this application', 'no_offer');
    if (o.status !== 'approved' || !o.approvedBy)
      return refuse('The offer is not approved', 'offer_not_approved');
    if (o.approvedBy === o.draftedBy) return refuse('The drafter cannot approve', 'self_approval');
    if (!o.expiresAt || isExpired(deps.clock.now(), o.expiresAt))
      return refuse('The offer has expired', 'offer_expired');
    return ok(undefined);
  };

  /** The candidate who owns the application, for accept and decline. */
  const ownerOf = async (tx: Tx, ctx: Ctx) =>
    ctx.actor.type === 'candidate' && ctx.actor.id
      ? !!(await ownedApplication(tx, ctx.actor.id, ctx.applicationId))
      : null;

  const acceptOffer: TransitionGuard = async (tx, ctx) => {
    const owner = await ownerOf(tx, ctx);
    if (owner === null) return refuse('Only the candidate accepts an offer', 'wrong_actor');
    if (!owner) return refuse('This application is not yours', 'not_owner');
    const o = await openOffer(tx, ctx.applicationId);
    if (!o) return refuse('There is no offer for this application', 'no_offer');
    if (o.status !== 'accepted' || !o.acceptName || !o.acceptedAt)
      return refuse('The offer was not accepted', 'offer_wrong_state');
    if (!o.expiresAt || o.acceptedAt > o.expiresAt) return refuse('The offer had expired', 'offer_expired');
    return ok(undefined);
  };

  const declineOffer: TransitionGuard = async (tx, ctx) => {
    if (ctx.actor.type === 'system') {
      const o = await openOffer(tx, ctx.applicationId);
      if (!o) return refuse('There is no offer for this application', 'no_offer');
      if (o.status !== 'expired') return refuse('The offer did not expire', 'offer_wrong_state');
      if (!o.expiresAt || !isExpired(deps.clock.now(), o.expiresAt))
        return refuse('The offer has not expired yet', 'offer_expired');
      return ok(undefined);
    }
    const owner = await ownerOf(tx, ctx);
    if (owner === null) return refuse('Only the candidate or the expiry job declines', 'wrong_actor');
    if (!owner) return refuse('This application is not yours', 'not_owner');
    const o = await openOffer(tx, ctx.applicationId);
    if (!o) return refuse('There is no offer for this application', 'no_offer');
    if (o.status !== 'declined') return refuse('The offer was not declined', 'offer_wrong_state');
    if (!o.expiresAt || isExpired(deps.clock.now(), o.expiresAt))
      return refuse('The offer has expired', 'offer_expired');
    return ok(undefined);
  };

  const withdrawOffer: TransitionGuard = async (tx, ctx) => {
    if (ctx.actor.type !== 'human' || !ctx.actor.id) return refuse('Only a person withdraws', 'wrong_actor');
    const id = ctx.actor.id;
    if ((await deps.identity.getRoles([id])).get(id) !== 'hr_admin')
      return refuse('Only an hr_admin withdraws an approved offer', 'not_hr_admin');
    // An old withdrawn row must not stand in: while an approved offer exists the application is still offered.
    if (await openOffer(tx, ctx.applicationId))
      return refuse('The offer was not withdrawn', 'offer_wrong_state');
    const [last] = await tx
      .select()
      .from(offers)
      .where(and(eq(offers.applicationId, ctx.applicationId), eq(offers.status, 'withdrawn')))
      .orderBy(desc(offers.closedAt), desc(offers.createdAt))
      .limit(1);
    if (!last) return refuse('There is no offer for this application', 'no_offer');
    if (last.closedBy !== id) return refuse('Someone else closed that offer', 'not_closer');
    if ((last.closedReason?.length ?? 0) < 10) return refuse('A reason is required', 'no_reason');
    return ok(undefined);
  };

  registry.register('send_offer', sendOffer);
  registry.register('accept_offer', acceptOffer);
  registry.register('decline_offer', declineOffer);
  registry.register('withdraw_offer', withdrawOffer);
}
