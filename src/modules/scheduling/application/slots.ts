import { and, asc, eq, exists, gt, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type Identity, type SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import { bookings, panelScores, vivaSlots } from '../infrastructure/schema';

type Deps = { db: Db; clock: Clock; audit: AuditWriter; identity: Pick<Identity, 'getRoles'> };

export type Slot = {
  id: string;
  jobPostingId: string;
  startsAt: Date;
  endsAt: Date;
  location: string;
  room: string;
  panelUserIds: string[];
  chairUserId: string;
  bookedBy?: boolean;
};

const text = z.string().trim().min(1).max(200);
const createInput = z.object({
  jobPostingId: z.string().uuid(),
  startsAt: z.date(),
  endsAt: z.date(),
  location: text,
  room: text,
  panelUserIds: z.array(z.string().uuid()).min(1).max(10),
  chairUserId: z.string().uuid(),
});
const bad = (m: string) => err(new DomainError('validation_failed', m));
const toSlot = (r: typeof vivaSlots.$inferSelect, bookedBy?: boolean): Slot => ({
  id: r.id,
  jobPostingId: r.jobPostingId,
  startsAt: r.startsAt,
  endsAt: r.endsAt,
  location: r.location,
  room: r.room,
  panelUserIds: r.panelUserIds,
  chairUserId: r.chairUserId,
  ...(bookedBy === undefined ? {} : { bookedBy }),
});

export function createSlots(deps: Deps) {
  const hr = (user: SessionUser): Result<SessionUser> => {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, ['hr_recruiter', 'hr_admin']) : staff;
  };
  const audit = (tx: Tx, user: SessionUser, action: string, slotId: string, data: Record<string, unknown>) =>
    deps.audit.append(tx, {
      actor: { type: 'human', id: user.id },
      action,
      entityType: 'viva_slot',
      entityId: slotId,
      data,
    });

  /** Locks members in sorted order (no deadlock between creates), then checks nobody is double-booked. */
  async function memberFree(
    tx: Tx,
    members: string[],
    range: { startsAt: Date; endsAt: Date },
    exceptSlot?: string,
  ) {
    for (const m of [...members].sort()) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${m}))`);
    const clash = await tx
      .select({ id: vivaSlots.id })
      .from(vivaSlots)
      .where(
        and(
          sql`${vivaSlots.panelUserIds} && ARRAY[${sql.join(
            members.map((m) => sql`${m}::uuid`),
            sql`, `,
          )}]::uuid[]`,
          lt(vivaSlots.startsAt, range.endsAt),
          gt(vivaSlots.endsAt, range.startsAt),
          exceptSlot ? sql`${vivaSlots.id} <> ${exceptSlot}` : undefined,
        ),
      )
      .limit(1);
    return clash.length === 0;
  }

  async function create(user: SessionUser, input: unknown): Promise<Result<Slot>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    const p = createInput.safeParse(input);
    if (!p.success) return bad('Invalid slot');
    const i = p.data;
    const panel = [...new Set(i.panelUserIds)];
    if (i.endsAt <= i.startsAt) return bad('The slot must end after it starts');
    if (!panel.includes(i.chairUserId)) return bad('The chair must be a panel member');
    const roles = await deps.identity.getRoles(panel);
    if (panel.some((id) => roles.get(id) !== 'panel'))
      return bad('Every panel member must have the panel role');
    return withTx(deps.db, async (tx) => {
      if (!(await memberFree(tx, panel, i)))
        return err(new DomainError('conflict', 'A panel member has another slot at this time'));
      const [row] = await tx
        .insert(vivaSlots)
        .values({ ...i, panelUserIds: panel, createdBy: user.id, createdAt: deps.clock.now() })
        .returning();
      await audit(tx, user, 'viva.slot_created', row!.id, {
        jobPostingId: i.jobPostingId,
        panelSize: panel.length,
        chairUserId: i.chairUserId,
      });
      return ok(toSlot(row!));
    });
  }

  async function list(user: SessionUser, q: { jobPostingId: string }): Promise<Result<Slot[]>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    if (!z.string().uuid().safeParse(q.jobPostingId).success) return bad('Invalid job');
    const rows = await deps.db
      .select({
        s: vivaSlots,
        booked: sql<boolean>`${exists(
          deps.db
            .select({ one: sql`1` })
            .from(bookings)
            .where(and(eq(bookings.slotId, vivaSlots.id), eq(bookings.status, 'active'))),
        )}`,
      })
      .from(vivaSlots)
      .where(eq(vivaSlots.jobPostingId, q.jobPostingId))
      .orderBy(asc(vivaSlots.startsAt));
    return ok(rows.map((r) => toSlot(r.s, r.booked)));
  }

  const lockSlot = async (tx: Tx, slotId: string) =>
    (await tx.select().from(vivaSlots).where(eq(vivaSlots.id, slotId)).for('update'))[0];

  async function remove(user: SessionUser, slotId: string): Promise<Result<void>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    if (!z.string().uuid().safeParse(slotId).success)
      return err(new DomainError('not_found', 'Slot not found'));
    return withTx(deps.db, async (tx) => {
      const slot = await lockSlot(tx, slotId);
      if (!slot) return err(new DomainError('not_found', 'Slot not found'));
      // Any booking, even a closed one, is history that references the slot.
      const [b] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.slotId, slotId))
        .limit(1);
      if (b) return err(new DomainError('conflict', 'This slot has a booking'));
      await tx.delete(vivaSlots).where(eq(vivaSlots.id, slotId));
      await audit(tx, user, 'viva.slot_removed', slotId, { jobPostingId: slot.jobPostingId });
      return ok(undefined);
    });
  }

  async function removeMember(
    user: SessionUser,
    i: { slotId: string; memberId: string; newChairId?: string },
  ): Promise<Result<Slot>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    const uuid = z.string().uuid();
    if (!uuid.safeParse(i.slotId).success) return err(new DomainError('not_found', 'Slot not found'));
    if (
      !uuid.safeParse(i.memberId).success ||
      (i.newChairId !== undefined && !uuid.safeParse(i.newChairId).success)
    )
      return bad('Invalid member');
    return withTx(deps.db, async (tx) => {
      const slot = await lockSlot(tx, i.slotId);
      if (!slot) return err(new DomainError('not_found', 'Slot not found'));
      if (!slot.panelUserIds.includes(i.memberId)) return bad('That user is not on this panel');
      const [sheet] = await tx
        .select({ id: panelScores.id })
        .from(panelScores)
        .innerJoin(bookings, eq(bookings.id, panelScores.bookingId))
        .where(and(eq(bookings.slotId, i.slotId), eq(panelScores.memberId, i.memberId)))
        .limit(1);
      if (sheet) return err(new DomainError('conflict', 'This member has already submitted a score sheet'));
      const panel = slot.panelUserIds.filter((id) => id !== i.memberId);
      if (panel.length === 0) return bad('A slot needs at least one panel member');
      let chair = slot.chairUserId;
      if (i.memberId === slot.chairUserId) {
        if (!i.newChairId || !panel.includes(i.newChairId))
          return bad('Name a new chair from the remaining panel');
        chair = i.newChairId;
      }
      // One UPDATE keeps the chair-in-panel CHECK true.
      const [row] = await tx
        .update(vivaSlots)
        .set({ panelUserIds: panel, chairUserId: chair })
        .where(eq(vivaSlots.id, i.slotId))
        .returning();
      await audit(tx, user, 'viva.slot_member_removed', i.slotId, {
        memberId: i.memberId,
        chairUserId: chair,
      });
      return ok(toSlot(row!));
    });
  }

  return { create, list, remove, removeMember };
}

export type Slots = ReturnType<typeof createSlots>;
