import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { createAssessmentSummaries } from '@/modules/evaluation';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import {
  candidateCode,
  type ApplicationStatus,
  type IdentifiedSubject,
  type Pipeline,
} from '@/modules/pipeline';
import type { Db } from '@/shared/db/client';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import { canReschedule, hasStarted } from '../domain/slot';
import { bookings, vivaSlots } from '../infrastructure/schema';
import type { ScoreRead, Scoring } from './scoring';
import type { Slot } from './slots';

export type AssessmentSummary = NonNullable<
  Awaited<ReturnType<ReturnType<typeof createAssessmentSummaries>>> extends Map<string, infer V> ? V : never
>;

type Deps = {
  db: Db;
  clock: Clock;
  pipeline: Pick<Pipeline, 'getForAssessment' | 'identifiedSubject' | 'getApplicationForUser'>;
  assessmentSummaries: ReturnType<typeof createAssessmentSummaries>;
  scoring: Pick<Scoring, 'read'>;
};

/** A row in "my vivas". Deliberately has no identity: that is only in the brief. */
export type VivaListItem = {
  bookingId: string;
  applicationId: string;
  candidateCode: string;
  status: string;
  slot: Slot;
};

export type CandidateBooking = {
  status: ApplicationStatus;
  booking: { id: string; slot: Slot; canReschedule: boolean } | null;
};

export type VivaBrief = {
  candidateCode: string;
  applicationStatus: ApplicationStatus;
  bookingStatus: string;
  candidate: Pick<IdentifiedSubject, 'fullName' | 'phone' | 'district'>;
  slot: Slot;
  /** False until the slot's start time: the sheet and outcome are not open yet. */
  started: boolean;
  assessment: AssessmentSummary | null;
  scores: ScoreRead;
};

const HR = ['hr_recruiter', 'hr_admin'] as const;
/** `viva_scheduled` and every status after it that still belongs to a candidate who was interviewed. */
const IDENTITY_STATUSES: readonly ApplicationStatus[] = [
  'viva_scheduled',
  'viva_completed',
  'selected',
  'not_selected',
  'offered',
  'hired',
  'offer_declined',
];
/** Panel members see only the booking that stands; a cancelled or no-show one is HR history. */
const PANEL_VISIBLE = ['active', 'completed'];
const notFound = () => err(new DomainError('not_found', 'Viva not found'));

export function createViews(deps: Deps) {
  const viewer = (user: SessionUser): Result<SessionUser> => {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, ['panel', ...HR]) : staff;
  };
  const toSlot = (r: typeof vivaSlots.$inferSelect): Slot => ({
    id: r.id,
    jobPostingId: r.jobPostingId,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    location: r.location,
    room: r.room,
    panelUserIds: r.panelUserIds,
    chairUserId: r.chairUserId,
  });

  async function myVivas(user: SessionUser): Promise<Result<VivaListItem[]>> {
    const auth = viewer(user);
    if (!auth.ok) return auth;
    const rows = await deps.db
      .select({ b: bookings, s: vivaSlots })
      .from(bookings)
      .innerJoin(vivaSlots, eq(vivaSlots.id, bookings.slotId))
      .orderBy(desc(vivaSlots.startsAt));
    const mine = rows.filter(
      (r) =>
        user.role !== 'panel' || (r.s.panelUserIds.includes(user.id) && PANEL_VISIBLE.includes(r.b.status)),
    );
    const items: VivaListItem[] = [];
    for (const r of mine)
      items.push({
        bookingId: r.b.id,
        applicationId: r.b.applicationId,
        candidateCode: candidateCode(r.b.applicationId),
        status: r.b.status,
        slot: toSlot(r.s),
      });
    return ok(items);
  }

  async function brief(user: SessionUser, bookingId: string): Promise<Result<VivaBrief>> {
    const auth = viewer(user);
    if (!auth.ok) return auth;
    if (!z.string().uuid().safeParse(bookingId).success) return notFound();
    const [row] = await deps.db
      .select({ b: bookings, s: vivaSlots })
      .from(bookings)
      .innerJoin(vivaSlots, eq(vivaSlots.id, bookings.slotId))
      .where(eq(bookings.id, bookingId));
    if (!row) return notFound();
    if (
      user.role === 'panel' &&
      !(row.s.panelUserIds.includes(user.id) && PANEL_VISIBLE.includes(row.b.status))
    )
      return notFound();
    const app = await deps.pipeline.getForAssessment(row.b.applicationId);
    if (!app || !IDENTITY_STATUSES.includes(app.status)) return notFound();
    const who = await deps.pipeline.identifiedSubject(row.b.applicationId);
    if (!who) return notFound();
    const scores = await deps.scoring.read(user, bookingId);
    if (!scores.ok) return scores;
    const summary = (await deps.assessmentSummaries([row.b.applicationId])).get(row.b.applicationId) ?? null;
    return ok({
      candidateCode: who.candidateCode,
      applicationStatus: app.status,
      bookingStatus: row.b.status,
      candidate: { fullName: who.fullName, phone: who.phone, district: who.district },
      slot: toSlot(row.s),
      started: hasStarted(deps.clock.now(), row.s.startsAt),
      assessment: summary,
      scores: scores.value,
    });
  }

  /** The candidate's own active booking. The panel is never shown to them. */
  async function candidateBooking(
    user: SessionUser,
    applicationId: string,
  ): Promise<Result<CandidateBooking>> {
    if (!z.string().uuid().safeParse(applicationId).success) return notFound();
    const app = await deps.pipeline.getApplicationForUser(user.id, applicationId);
    if (!app) return notFound();
    const [row] = await deps.db
      .select({ b: bookings, s: vivaSlots })
      .from(bookings)
      .innerJoin(vivaSlots, eq(vivaSlots.id, bookings.slotId))
      .where(and(eq(bookings.applicationId, applicationId), eq(bookings.status, 'active')));
    return ok({
      status: app.status,
      booking: row
        ? {
            id: row.b.id,
            slot: { ...toSlot(row.s), panelUserIds: [], chairUserId: '' },
            canReschedule: canReschedule(deps.clock.now(), row.s.startsAt, row.b.rescheduleCount),
          }
        : null,
    });
  }

  return { myVivas, brief, candidateBooking };
}
export type Views = ReturnType<typeof createViews>;
