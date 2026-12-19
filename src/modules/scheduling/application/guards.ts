import { and, eq } from 'drizzle-orm';
import type { Identity } from '@/modules/identity';
import type { GuardRegistry, TransitionGuard } from '@/modules/pipeline';
import type { Db, Tx } from '@/shared/db/client';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import { hasStarted } from '../domain/slot';
import { bookings, panelScores, vivaSlots } from '../infrastructure/schema';

type Deps = { db: Db; clock: Clock; identity: Pick<Identity, 'getRoles'> };

const HR = ['hr_recruiter', 'hr_admin'];
/** One refusal for every action that needs the viva to have started. */
export const notStarted = () =>
  err(new DomainError('conflict', 'The viva has not started yet', { reason: 'slot_not_started' }));
const refuse = (message: string, reason: string) => err(new DomainError('forbidden', message, { reason }));

/**
 * Runs inside the transition's transaction, after the application row is locked (lock order: application,
 * then booking). The booking lock also blocks a concurrent score submit, so the sheet count cannot change
 * between the check and the commit.
 */
async function lockedBooking(tx: Tx, applicationId: string) {
  const [b] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.applicationId, applicationId), eq(bookings.status, 'active')))
    .for('update');
  if (!b) return null;
  const [slot] = await tx.select().from(vivaSlots).where(eq(vivaSlots.id, b.slotId));
  return slot ? { booking: b, slot } : null;
}

export function registerGuards(registry: GuardRegistry, deps: Deps): void {
  const base = async (
    tx: Tx,
    ctx: Parameters<TransitionGuard>[1],
  ): Promise<
    Result<{ slot: typeof vivaSlots.$inferSelect; isHr: boolean; actorId: string; bookingId: string }>
  > => {
    // Defence in depth: the transition table already limits these events to humans.
    if (ctx.actor.type !== 'human' || !ctx.actor.id)
      return err(new DomainError('human_decision_required', 'Only a person can decide this'));
    const found = await lockedBooking(tx, ctx.applicationId);
    if (!found)
      return err(new DomainError('conflict', 'There is no active viva booking for this application'));
    const role = (await deps.identity.getRoles([ctx.actor.id])).get(ctx.actor.id);
    return ok({
      slot: found.slot,
      isHr: !!role && HR.includes(role),
      actorId: ctx.actor.id,
      bookingId: found.booking.id,
    });
  };

  const decide: TransitionGuard = async (tx, ctx) => {
    const b = await base(tx, ctx);
    if (!b.ok) return b;
    const { slot, isHr, actorId, bookingId } = b.value;
    if (!isHr && actorId !== slot.chairUserId)
      return refuse('Only the chair or HR records the outcome', 'not_chair_or_hr');
    if (!hasStarted(deps.clock.now(), slot.startsAt)) return notStarted();
    const sheets = await tx
      .select({ memberId: panelScores.memberId })
      .from(panelScores)
      .where(eq(panelScores.bookingId, bookingId));
    // Membership, not a count: a sheet from a member since removed must not stand in for a missing one.
    const done = new Set(sheets.map((s) => s.memberId));
    const submitted = slot.panelUserIds.filter((id) => done.has(id)).length;
    if (submitted !== slot.panelUserIds.length)
      return err(
        new DomainError(
          'conflict',
          `${submitted} of ${slot.panelUserIds.length} panel members have submitted`,
          {
            reason: 'sheets_missing',
          },
        ),
      );
    return ok(undefined);
  };

  const noShow: TransitionGuard = async (tx, ctx) => {
    const b = await base(tx, ctx);
    if (!b.ok) return b;
    const { slot, isHr, actorId, bookingId } = b.value;
    if (!isHr && !slot.panelUserIds.includes(actorId))
      return refuse('Only the panel or HR records a no-show', 'not_panel_or_hr');
    // A sheet means the viva took place; from then on the chair decides.
    const [sheet] = await tx
      .select({ id: panelScores.id })
      .from(panelScores)
      .where(eq(panelScores.bookingId, bookingId))
      .limit(1);
    if (sheet)
      return err(
        new DomainError('conflict', 'The viva took place; a score sheet exists', { reason: 'sheets_exist' }),
      );
    if (!hasStarted(deps.clock.now(), slot.startsAt)) return notStarted();
    return ok(undefined);
  };

  registry.register('complete_viva', decide);
  registry.register('select_candidate', decide);
  registry.register('reject_candidate', decide);
  registry.register('record_no_show', noShow);
}
