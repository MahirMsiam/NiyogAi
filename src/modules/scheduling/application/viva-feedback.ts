import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type Identity, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import { candidateCode, type Pipeline } from '@/modules/pipeline';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import type { DomainEvent } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Clock, type Locale, type Result } from '@/shared/kernel';
import type { Rating, VivaCriterion } from '../domain/rubric';
import { averageRatings } from '../domain/scores';
import { buildLapsed, buildNotSelected, lapseStepOf, type VivaReport } from '../domain/viva-report';
import { bookings, panelScores, vivaFeedback } from '../infrastructure/schema';

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  notify: Notify;
  appUrl: string;
  jobs: Pick<Jobs, 'getJobSchedule'>;
  identity: Pick<Identity, 'getEmail'>;
  pipeline: Pick<Pipeline, 'getForAssessment' | 'lockStatus'>;
};

export type VivaFeedbackDraft = {
  applicationId: string;
  candidateCode: string;
  jobTitle: string;
  report: VivaReport;
  createdAt: Date;
};
/** `createdAt` is the release time. */
export type VivaFeedbackRead = { kind: VivaReport['kind']; report: VivaReport; createdAt: Date };

const HR = ['hr_recruiter', 'hr_admin'] as const;
const OPEN = ['not_selected', 'lapsed'] as const;
const lapsedKey = (createdAt: Date) => `lapsed:${createdAt.getTime()}`;
const notFound = () => err(new DomainError('not_found', 'Feedback not found'));

export function createVivaFeedback(deps: Deps) {
  const { pipeline } = deps;

  async function notifyReleased(
    tx: Tx,
    app: { applicationId: string; userId: string; jobPostingId: string; locale: Locale },
    kind: string,
  ): Promise<void> {
    const to = await deps.identity.getEmail(app.userId);
    const job = await deps.jobs.getJobSchedule(app.jobPostingId);
    if (!to || !job) return;
    await deps.notify.enqueueEmail(tx, {
      to,
      template: 'feedback_ready',
      locale: app.locale,
      data: {
        jobTitle: app.locale === 'bn' ? job.titleBn : job.titleEn,
        portalUrl: `${deps.appUrl}/${app.locale}/me/feedback/${app.applicationId}`,
      },
      idempotencyKey: `feedback_ready:${app.applicationId}:viva:${kind}`,
    });
  }

  const created = (tx: Tx, applicationId: string, action: string, kind: string, status: string) =>
    deps.audit.append(tx, {
      actor: SYSTEM,
      action,
      entityType: 'application',
      entityId: applicationId,
      data: { kind, status },
    });

  async function onTransitioned(event: DomainEvent, tx: Tx): Promise<void> {
    const p = event.payload as { applicationId: string; to?: string; event?: string };
    if (p.to !== 'not_selected' && p.to !== 'lapsed') return;
    const app = await pipeline.getForAssessment(p.applicationId);
    if (!app) return;
    // An overturned or reopened application gets no report; the lock keeps it that way until we commit.
    if ((await pipeline.lockStatus(tx, p.applicationId)) !== p.to) return;

    if (p.to === 'not_selected') {
      // The booking the outcome closed. Cancelled and no-show bookings never feed a report.
      const [booking] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.applicationId, p.applicationId), eq(bookings.status, 'completed')))
        .orderBy(desc(bookings.closedAt))
        .limit(1);
      if (!booking) throw new Error('No completed viva booking for this application');
      // Ratings only: the comment and the member id are never selected.
      const sheets = await tx
        .select({ ratings: panelScores.ratings })
        .from(panelScores)
        .where(eq(panelScores.bookingId, booking.id));
      const averages = sheets.length
        ? averageRatings(sheets as unknown as { ratings: Record<VivaCriterion, Rating> }[])
        : null;
      const [row] = await tx
        .insert(vivaFeedback)
        .values({
          applicationId: p.applicationId,
          kind: 'not_selected',
          report: buildNotSelected({ language: app.locale, averages }),
        })
        .onConflictDoNothing()
        .returning({ id: vivaFeedback.id });
      if (row) await created(tx, p.applicationId, 'viva_feedback.created', 'not_selected', 'draft');
      return;
    }

    const step = lapseStepOf(p.event ?? '');
    if (!step) return;
    // shortcut: late event after reopen can write a stale draft, upgrade if events can reorder
    // A no-show notice waits for HR (D12); the other lapses are released at once (D8).
    const draft = step === 'viva_attendance';
    const report = buildLapsed({ language: app.locale, step });
    const state = draft
      ? { status: 'draft', releasedAt: null }
      : { status: 'released', releasedAt: deps.clock.now() };
    const [row] = await tx
      .insert(vivaFeedback)
      .values({ applicationId: p.applicationId, kind: 'lapsed', report, ...state })
      .onConflictDoUpdate({
        target: [vivaFeedback.applicationId, vivaFeedback.kind],
        // A later lapse after a reopen replaces the old notice; a redelivered event (same step) changes nothing.
        set: { report, ...state, releasedBy: null, createdAt: sql`now()` },
        setWhere: sql`${vivaFeedback.report}->>'step' IS DISTINCT FROM ${step}`,
      })
      .returning({ createdAt: vivaFeedback.createdAt });
    if (!row) return;
    await created(
      tx,
      p.applicationId,
      draft ? 'viva_feedback.created' : 'viva_feedback.released',
      'lapsed',
      draft ? 'draft' : 'released',
    );
    if (!draft) await notifyReleased(tx, app, lapsedKey(row.createdAt));
  }

  async function release(user: SessionUser, applicationId: string): Promise<Result<void>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    if (!z.string().uuid().safeParse(applicationId).success) return notFound();
    const app = await pipeline.getForAssessment(applicationId);
    if (!app) return notFound();
    return withTx(deps.db, async (tx): Promise<Result<void>> => {
      const status = await pipeline.lockStatus(tx, applicationId);
      if (status !== 'not_selected' && status !== 'lapsed') {
        return err(new DomainError('conflict', 'This application has moved on'));
      }
      // A reopened application can hold an old no-show draft and a new not_selected one: release the match.
      const [row] = await tx
        .update(vivaFeedback)
        .set({ status: 'released', releasedBy: user.id, releasedAt: deps.clock.now() })
        .where(
          and(
            eq(vivaFeedback.applicationId, applicationId),
            eq(vivaFeedback.kind, status),
            eq(vivaFeedback.status, 'draft'),
          ),
        )
        .returning({ id: vivaFeedback.id, createdAt: vivaFeedback.createdAt });
      if (!row) {
        const [done] = await tx
          .select({ id: vivaFeedback.id })
          .from(vivaFeedback)
          .where(and(eq(vivaFeedback.applicationId, applicationId), eq(vivaFeedback.kind, status)));
        return done ? err(new DomainError('conflict', 'Already released')) : notFound();
      }
      await deps.audit.append(tx, {
        actor: { type: 'human', id: user.id },
        action: 'viva_feedback.released',
        entityType: 'application',
        entityId: applicationId,
        data: { applicationId, kind: status },
      });
      await notifyReleased(tx, app, status === 'lapsed' ? lapsedKey(row.createdAt) : status);
      return ok(undefined);
    });
  }

  async function listDrafts(user: SessionUser): Promise<Result<VivaFeedbackDraft[]>> {
    const staff = requireStaff(user);
    if (!staff.ok) return staff;
    const role = requireRole(user, HR);
    if (!role.ok) return role;
    const rows = await deps.db
      .select()
      .from(vivaFeedback)
      .where(eq(vivaFeedback.status, 'draft'))
      .orderBy(vivaFeedback.createdAt);
    const out: VivaFeedbackDraft[] = [];
    for (const r of rows) {
      const app = await pipeline.getForAssessment(r.applicationId);
      // Only drafts that still match where the application is (a reopened no-show is not shown).
      if (!app || app.status !== r.kind) continue;
      const job = await deps.jobs.getJobSchedule(app.jobPostingId);
      out.push({
        applicationId: r.applicationId,
        candidateCode: candidateCode(r.applicationId),
        jobTitle: job ? job.titleEn : '',
        report: r.report,
        createdAt: r.createdAt,
      });
    }
    return ok(out);
  }

  async function getForUser(userId: string, applicationId: string): Promise<Result<VivaFeedbackRead>> {
    const app = await pipeline.getForAssessment(applicationId);
    if (!app || app.userId !== userId) return notFound();
    const rows = await deps.db
      .select()
      .from(vivaFeedback)
      .where(
        and(
          eq(vivaFeedback.applicationId, applicationId),
          eq(vivaFeedback.status, 'released'),
          inArray(vivaFeedback.kind, [...OPEN]),
        ),
      )
      .orderBy(desc(vivaFeedback.releasedAt));
    // A lapsed notice is stale once HR reopens the application.
    const row = rows.find((r) => r.kind !== 'lapsed' || app.status === 'lapsed');
    return row ? ok({ kind: row.report.kind, report: row.report, createdAt: row.releasedAt! }) : notFound();
  }

  return { onTransitioned, release, listDrafts, getForUser };
}
export type VivaFeedback = ReturnType<typeof createVivaFeedback>;
