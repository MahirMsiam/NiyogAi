import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db } from '@/shared/db/client';
import type { EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, type Band, type Clock, type Locale, type Result } from '@/shared/kernel';
import { checkReviewable } from '../domain/review-request';
import { applications, candidates, decisions, reviewRequests } from '../infrastructure/schema';
import { lockStatus, ownedApplication } from './queries';
import { candidateCode, isUuid } from './staff-queue';
import { transitionInTx } from './transition';
import { NO_GUARDS } from './guards';

export type ReviewRequestView = {
  id: string;
  applicationId: string;
  stage: 'screening' | 'assessment';
  status: 'open' | 'upheld' | 'overturned';
  requestedAt: Date;
};
/** Blind: a code, never a name. The message is the candidate's own words. */
export type ReviewRequestItem = ReviewRequestView & {
  candidateCode: string;
  jobTitleBn: string;
  jobTitleEn: string;
  message: string;
};
export type ReviewRequestDecision = { outcome: 'uphold' | 'overturn'; reason: string };

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getJobTitles'>;
  emailOf: (userId: string) => Promise<string | null>;
  appUrl: string;
};

const message = z.string().trim().min(1).max(2000);
const OUTCOME_TEXT = {
  bn: { uphold: 'সিদ্ধান্ত বহাল থেকেছে', overturn: 'সিদ্ধান্ত বদলানো হয়েছে, আপনি পরবর্তী ধাপে এগিয়েছেন' },
  en: { uphold: 'The decision stands', overturn: 'The decision was changed and you move to the next step' },
} as const;

const toView = (r: typeof reviewRequests.$inferSelect): ReviewRequestView => ({
  id: r.id,
  applicationId: r.applicationId,
  stage: r.stage as ReviewRequestView['stage'],
  status: r.status,
  requestedAt: r.requestedAt,
});

export function reviewRequestService(deps: Deps) {
  const reviewer = (user: SessionUser): Result<SessionUser> => {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, ['hr_recruiter', 'hr_admin']) : staff;
  };

  async function create(
    user: SessionUser,
    applicationId: string,
    text: string,
  ): Promise<Result<ReviewRequestView>> {
    const parsed = message.safeParse(text);
    if (!parsed.success)
      return err(new DomainError('validation_failed', 'Write a message (1-2000 characters)'));
    return withTx(deps.db, async (tx) => {
      // Someone else's application looks the same as a missing one.
      const app = await ownedApplication(tx, user.id, applicationId);
      if (!app) return err(new DomainError('not_found', 'Application not found'));
      const [latest] = await tx
        .select()
        .from(decisions)
        .where(eq(decisions.applicationId, app.id))
        .orderBy(desc(decisions.decidedAt), desc(decisions.id))
        .limit(1);
      if (app.status !== 'declined')
        return err(new DomainError('conflict', 'Only a declined application can be reviewed'));
      const ok_ = checkReviewable(latest, deps.clock.now());
      if (!ok_.ok) return ok_;
      const { stage } = ok_.value;
      const [row] = await tx
        .insert(reviewRequests)
        .values({ applicationId: app.id, stage, message: parsed.data, requestedAt: deps.clock.now() })
        .onConflictDoNothing()
        .returning();
      if (row) {
        await deps.audit.append(tx, {
          actor: { type: 'candidate', id: user.id },
          action: 'review_request.created',
          entityType: 'application',
          entityId: app.id,
          data: { requestId: row.id, stage },
        });
        return ok(toView(row));
      }
      const [existing] = await tx
        .select()
        .from(reviewRequests)
        .where(and(eq(reviewRequests.applicationId, app.id), eq(reviewRequests.stage, stage)));
      return ok(toView(existing!));
    });
  }

  const itemsOf = async (rows: { r: typeof reviewRequests.$inferSelect; jobPostingId: string }[]) => {
    const titles = await deps.jobs.getJobTitles([...new Set(rows.map((x) => x.jobPostingId))]);
    return rows.map(({ r, jobPostingId }) => ({
      ...toView(r),
      candidateCode: candidateCode(r.applicationId),
      jobTitleBn: titles.get(jobPostingId)?.titleBn ?? '',
      jobTitleEn: titles.get(jobPostingId)?.titleEn ?? '',
      message: r.message,
    }));
  };
  const requestRows = () =>
    deps.db
      .select({ r: reviewRequests, jobPostingId: applications.jobPostingId })
      .from(reviewRequests)
      .innerJoin(applications, eq(applications.id, reviewRequests.applicationId));

  async function list(user: SessionUser): Promise<Result<ReviewRequestItem[]>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    const rows = await requestRows()
      .where(eq(reviewRequests.status, 'open'))
      .orderBy(asc(reviewRequests.requestedAt), asc(reviewRequests.id))
      .limit(100);
    return ok(await itemsOf(rows));
  }

  async function get(user: SessionUser, requestId: string): Promise<Result<ReviewRequestItem>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    const rows = isUuid(requestId) ? await requestRows().where(eq(reviewRequests.id, requestId)) : [];
    const [item] = await itemsOf(rows.slice(0, 1));
    return item ? ok(item) : err(new DomainError('not_found', 'Review request not found'));
  }

  async function decide(
    staff: SessionUser,
    requestId: string,
    cmd: ReviewRequestDecision,
  ): Promise<Result<{ status: 'upheld' | 'overturned' }>> {
    const allowed = reviewer(staff);
    if (!allowed.ok) return allowed;
    const notFound = err(new DomainError('not_found', 'Review request not found'));
    if (!isUuid(requestId)) return notFound;
    const reason = cmd.reason.trim();
    if (reason.length < 10)
      return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));
    const status = cmd.outcome === 'overturn' ? 'overturned' : 'upheld';

    try {
      return await withTx(deps.db, async (tx) => {
        const [peek] = await tx
          .select({ applicationId: reviewRequests.applicationId })
          .from(reviewRequests)
          .where(eq(reviewRequests.id, requestId));
        if (!peek) return notFound;
        // Same lock order as create (application, then request) so the two cannot deadlock.
        const appStatus = await lockStatus(tx, peek.applicationId);
        const [req] = await tx
          .select()
          .from(reviewRequests)
          .where(eq(reviewRequests.id, requestId))
          .for('update');
        if (!req) return notFound;
        if (req.status !== 'open') return err(new DomainError('conflict', 'This request is already decided'));
        const [subject] = await tx
          .select({
            userId: candidates.userId,
            locale: candidates.preferredLocale,
            jobPostingId: applications.jobPostingId,
          })
          .from(applications)
          .innerJoin(candidates, eq(candidates.id, applications.candidateId))
          .where(eq(applications.id, req.applicationId));
        const [latest] = await tx
          .select({ aiBand: decisions.aiBand, stage: decisions.stage })
          .from(decisions)
          .where(eq(decisions.applicationId, req.applicationId))
          .orderBy(desc(decisions.decidedAt), desc(decisions.id))
          .limit(1);
        // The candidate may have moved on (reinstated, or declined again at a later stage).
        if (appStatus !== 'declined' || latest?.stage !== req.stage)
          return err(new DomainError('conflict', 'The application has moved on since this request'));

        await tx
          .update(reviewRequests)
          .set({ status, decidedBy: staff.id, decidedAt: deps.clock.now(), decisionReason: reason })
          .where(eq(reviewRequests.id, req.id));
        // Email before the transition: it appends the audit entry last, and a failure rolls all back.
        const to = subject && (await deps.emailOf(subject.userId));
        const title =
          subject && (await deps.jobs.getJobTitles([subject.jobPostingId])).get(subject.jobPostingId);
        if (subject && to && title) {
          const loc = subject.locale as Locale;
          await deps.notify.enqueueEmail(tx, {
            to,
            template: 'review_outcome',
            locale: loc,
            data: {
              jobTitle: loc === 'bn' ? title.titleBn : title.titleEn,
              outcome: OUTCOME_TEXT[loc][cmd.outcome],
              portalUrl: `${deps.appUrl}/${loc}/me/applications`,
            },
            idempotencyKey: `review_outcome:${req.id}`,
          });
        }
        await deps.audit.append(tx, {
          actor: { type: 'human', id: staff.id },
          action: 'review_request.decided',
          entityType: 'application',
          entityId: req.applicationId,
          data: { requestId: req.id, outcome: status },
        });
        if (cmd.outcome === 'overturn') {
          const r = await transitionInTx({ ...deps, guards: NO_GUARDS }, tx, {
            applicationId: req.applicationId,
            event: req.stage === 'screening' ? 'overturn_screening_decline' : 'overturn_assessment_decline',
            actor: { type: 'human', id: staff.id },
            reason,
            decision: {
              stage: req.stage as 'screening' | 'assessment',
              outcome: 'advance',
              aiBand: (latest?.aiBand as Band | null) ?? undefined,
            },
          });
          if (!r.ok) throw r.error;
        }
        return ok({ status });
      });
    } catch (e) {
      if (e instanceof DomainError) return err(e);
      throw e;
    }
  }

  return { create, list, get, decide };
}
