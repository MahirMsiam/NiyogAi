import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import { RECOMMENDATIONS, type Rating, type Recommendation, type VivaCriterion } from '../domain/rubric';
import { hasStarted } from '../domain/slot';
import { notStarted } from './guards';
import { bookings, panelScores, vivaSlots } from '../infrastructure/schema';

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  /** Locks the application row and returns its status (pipeline's `lockStatus`). */
  lockStatus: (tx: Tx, applicationId: string) => Promise<string | null>;
};

export type Sheet = {
  memberId: string;
  ratings: Record<VivaCriterion, Rating>;
  comment: string;
  recommendation: Recommendation;
  submittedAt: Date;
};
export type ScoreRead = {
  own: Sheet | null;
  others: Sheet[] | null;
  submittedCount: number;
  panelSize: number;
};

const rating = z.number().int().min(1).max(5);
const submitInput = z.object({
  bookingId: z.string().uuid(),
  ratings: z
    .object({ knowledge: rating, communication: rating, problem_solving: rating, role_fit: rating })
    .strict(),
  comment: z.string().max(2000),
  recommendation: z.enum(RECOMMENDATIONS),
});
export type ScoreSubmission = z.infer<typeof submitInput>;

const HR = ['hr_recruiter', 'hr_admin'] as const;
const notFound = () => err(new DomainError('not_found', 'Booking not found'));
const toSheet = (r: typeof panelScores.$inferSelect): Sheet => ({
  memberId: r.memberId,
  ratings: r.ratings as Sheet['ratings'],
  comment: r.comment ?? '',
  recommendation: r.recommendation as Recommendation,
  submittedAt: r.submittedAt,
});

export function createScoring(deps: Deps) {
  async function submit(user: SessionUser, input: unknown): Promise<Result<void>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, ['panel']);
    if (!role.ok) return role;
    const parsed = submitInput.safeParse(input);
    if (!parsed.success)
      return err(new DomainError('validation_failed', 'Give a rating of 1 to 5 for every criterion'));
    const i = parsed.data;
    return withTx(deps.db, async (tx) => {
      // Lock order: application row first, then the booking row.
      const [peek] = await tx
        .select({ applicationId: bookings.applicationId })
        .from(bookings)
        .where(eq(bookings.id, i.bookingId));
      if (!peek) return notFound();
      const status = await deps.lockStatus(tx, peek.applicationId);
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, i.bookingId)).for('update');
      if (!b) return notFound();
      // FOR SHARE: removeMember locks the slot row, so membership cannot change until we commit.
      const [slot] = await tx.select().from(vivaSlots).where(eq(vivaSlots.id, b.slotId)).for('share');
      if (!slot || !slot.panelUserIds.includes(user.id)) return notFound();
      if (b.status !== 'active' || status !== 'viva_scheduled')
        return err(new DomainError('conflict', 'This viva is no longer open for scoring'));
      if (!hasStarted(deps.clock.now(), slot.startsAt)) return notStarted();
      const [dup] = await tx
        .select({ id: panelScores.id })
        .from(panelScores)
        .where(and(eq(panelScores.bookingId, b.id), eq(panelScores.memberId, user.id)));
      if (dup) return err(new DomainError('conflict', 'You already submitted a score sheet'));
      await tx.insert(panelScores).values({
        bookingId: b.id,
        memberId: user.id,
        ratings: i.ratings,
        comment: i.comment,
        recommendation: i.recommendation,
        submittedAt: deps.clock.now(),
      });
      // Never the comment: IDs and the advisory recommendation only.
      await deps.audit.append(tx, {
        actor: { type: 'human', id: user.id },
        action: 'viva.score_submitted',
        entityType: 'booking',
        entityId: b.id,
        data: { bookingId: b.id, memberId: user.id, recommendation: i.recommendation },
      });
      return ok(undefined);
    });
  }

  async function read(user: SessionUser, bookingId: string): Promise<Result<ScoreRead>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, ['panel', ...HR]);
    if (!role.ok) return role;
    if (!z.string().uuid().safeParse(bookingId).success) return notFound();
    const [b] = await deps.db.select().from(bookings).where(eq(bookings.id, bookingId));
    if (!b) return notFound();
    const [slot] = await deps.db.select().from(vivaSlots).where(eq(vivaSlots.id, b.slotId));
    if (!slot) return notFound();
    const isPanel = user.role === 'panel';
    if (isPanel && !slot.panelUserIds.includes(user.id)) return notFound();
    const sheets = (await deps.db.select().from(panelScores).where(eq(panelScores.bookingId, b.id))).map(
      toSheet,
    );
    const own = sheets.find((s) => s.memberId === user.id) ?? null;
    const panelSize = slot.panelUserIds.length;
    const others = sheets.filter((s) => s.memberId !== user.id);
    // Only current members count: a sheet from a member since removed is not a sheet "in".
    const submittedCount = sheets.filter((s) => slot.panelUserIds.includes(s.memberId)).length;
    // Blind until the reader has scored, or (HR) until every sheet is in or the viva is completed.
    const visible = isPanel ? own !== null : submittedCount === panelSize || b.status === 'completed';
    return ok({ own, others: visible ? others : null, submittedCount, panelSize });
  }

  return { submit, read };
}
export type Scoring = ReturnType<typeof createScoring>;
