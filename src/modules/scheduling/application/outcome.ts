import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Pipeline } from '@/modules/pipeline';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db } from '@/shared/db/client';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import type { Rating, VivaCriterion } from '../domain/rubric';
import { averageRatings } from '../domain/scores';
import { bookings, panelScores } from '../infrastructure/schema';

type Deps = { db: Db; clock: Clock; audit: AuditWriter; pipeline: Pick<Pipeline, 'transitionInTx'> };

const HR = ['hr_recruiter', 'hr_admin'] as const;
const uuid = z.string().uuid();
const notFound = () => err(new DomainError('not_found', 'Booking not found'));

/** Thrown to roll the transaction back: a returned `err` would commit what was already written. */
class Abort extends Error {
  constructor(readonly error: DomainError) {
    super(error.message);
  }
}
const run = async (fn: () => Promise<Result<void>>): Promise<Result<void>> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Abort) return err(e.error);
    throw e;
  }
};
const must = (r: Result<unknown>) => {
  if (!r.ok) throw new Abort(r.error);
};

export function createOutcome(deps: Deps) {
  async function record(
    user: SessionUser,
    input: { bookingId: string; outcome: 'selected' | 'not_selected'; reason: string },
  ): Promise<Result<void>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, ['panel', ...HR]);
    if (!role.ok) return role;
    if (!uuid.safeParse(input.bookingId).success) return notFound();
    if (input.outcome !== 'selected' && input.outcome !== 'not_selected')
      return err(new DomainError('validation_failed', 'Outcome must be selected or not_selected'));
    const actor = { type: 'human' as const, id: user.id };
    return run(() =>
      withTx(deps.db, async (tx) => {
        // Peek unlocked: the application row must be locked before the booking row (the transition does it).
        const [peek] = await tx.select().from(bookings).where(eq(bookings.id, input.bookingId));
        if (!peek) return notFound();
        const { applicationId } = peek;
        must(await deps.pipeline.transitionInTx(tx, { applicationId, event: 'complete_viva', actor }));
        must(
          await deps.pipeline.transitionInTx(tx, {
            applicationId,
            event: input.outcome === 'selected' ? 'select_candidate' : 'reject_candidate',
            actor,
            reason: input.reason,
            decision: { stage: 'viva', outcome: input.outcome },
          }),
        );
        // The guard locked the application's active booking; it must be the one the caller named.
        const closed = await tx
          .update(bookings)
          .set({ status: 'completed', closedAt: deps.clock.now() })
          .where(and(eq(bookings.id, input.bookingId), eq(bookings.status, 'active')))
          .returning({ id: bookings.id });
        if (closed.length !== 1) throw new Abort(new DomainError('conflict', 'This viva is no longer open'));
        const sheets = await tx.select().from(panelScores).where(eq(panelScores.bookingId, input.bookingId));
        // IDs, numbers and the outcome only; never the comments (D7: the gap with the panel stays visible).
        await deps.audit.append(tx, {
          actor,
          action: 'viva.outcome_recorded',
          entityType: 'booking',
          entityId: input.bookingId,
          data: {
            bookingId: input.bookingId,
            applicationId,
            outcome: input.outcome,
            panelAverage: averageRatings(sheets as unknown as { ratings: Record<VivaCriterion, Rating> }[]),
          },
        });
        return ok(undefined);
      }),
    );
  }

  async function recordNoShow(user: SessionUser, bookingId: string): Promise<Result<void>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, ['panel', ...HR]);
    if (!role.ok) return role;
    if (!uuid.safeParse(bookingId).success) return notFound();
    const actor = { type: 'human' as const, id: user.id };
    return run(() =>
      withTx(deps.db, async (tx) => {
        const [peek] = await tx.select().from(bookings).where(eq(bookings.id, bookingId));
        if (!peek) return notFound();
        must(
          await deps.pipeline.transitionInTx(tx, {
            applicationId: peek.applicationId,
            event: 'record_no_show',
            actor,
          }),
        );
        const closed = await tx
          .update(bookings)
          .set({ status: 'no_show', closedAt: deps.clock.now() })
          .where(and(eq(bookings.id, bookingId), eq(bookings.status, 'active')))
          .returning({ id: bookings.id });
        if (closed.length !== 1) throw new Abort(new DomainError('conflict', 'This viva is no longer open'));
        await deps.audit.append(tx, {
          actor,
          action: 'viva.no_show_recorded',
          entityType: 'booking',
          entityId: bookingId,
          data: { bookingId, applicationId: peek.applicationId },
        });
        return ok(undefined);
      }),
    );
  }

  /** HR gives a no-show candidate one more invitation (D5). The pipeline restarts the booking window. */
  async function reopen(
    user: SessionUser,
    input: { applicationId: string; reason: string },
  ): Promise<Result<void>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    if (!uuid.safeParse(input.applicationId).success)
      return err(new DomainError('not_found', 'Application not found'));
    const actor = { type: 'human' as const, id: user.id };
    return run(() =>
      withTx(deps.db, async (tx) => {
        // One no-show earns one more invitation; a second no-show is final, and so is a reopened one that lapsed.
        const shows = await tx
          .select({ id: bookings.id, reopenedAt: bookings.reopenedAt })
          .from(bookings)
          .where(and(eq(bookings.applicationId, input.applicationId), eq(bookings.status, 'no_show')));
        const [show] = shows;
        if (shows.length !== 1 || !show || show.reopenedAt)
          return err(
            new DomainError(
              'conflict',
              shows.length === 0 ? 'No no-show to reopen' : 'This viva was already reopened once',
            ),
          );
        must(
          await deps.pipeline.transitionInTx(tx, {
            applicationId: input.applicationId,
            event: 'reschedule_viva',
            actor,
            reason: input.reason,
          }),
        );
        await tx.update(bookings).set({ reopenedAt: deps.clock.now() }).where(eq(bookings.id, show.id));
        await deps.audit.append(tx, {
          actor,
          action: 'viva.reopened',
          entityType: 'application',
          entityId: input.applicationId,
          data: { applicationId: input.applicationId },
        });
        return ok(undefined);
      }),
    );
  }

  return { record, recordNoShow, reopen };
}
export type Outcome = ReturnType<typeof createOutcome>;
