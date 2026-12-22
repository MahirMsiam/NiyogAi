import { createHash } from 'node:crypto';
import { and, asc, eq, gt, or } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db } from '@/shared/db/client';
import type { EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, type Band, type Clock, type Locale, type Result } from '@/shared/kernel';
import { applications, candidates } from '../infrastructure/schema';
import { transitionInTx } from './transition';
import { NO_GUARDS } from './guards';

export type QueueReason =
  'borderline' | 'ai_unavailable' | 'shadow_mode' | 'text_deadline' | 'decline_paused';

/** What the Level 1 screening stored. The evaluation module provides it (it cannot be imported here). */
export type ScreeningView = {
  redactedText: string | null;
  eligibility: unknown;
  reasons: unknown;
  fitScore: number | null;
  aiBand: Band | null;
  reviewReason: 'borderline' | 'shadow_mode' | 'ai_unavailable' | 'decline_paused' | null;
  injectionFlag: boolean;
};
/** The part of an assessment result a decision needs. The evaluation module provides it. */
export type AssessmentBandReader = (applicationId: string) => Promise<{ aiBand: Band | null } | null>;
export type ScreeningSummaries = (
  ids: string[],
) => Promise<
  Map<string, { aiBand: Band | null; score: number | null; reviewReason: ScreeningView['reviewReason'] }>
>;
export type ScreeningReader = (applicationId: string) => Promise<ScreeningView | null>;

export type BlindQueueItem = {
  applicationId: string;
  candidateCode: string;
  jobTitleBn: string;
  jobTitleEn: string;
  status: 'screen_review';
  aiBand: Band | null;
  fitScore: number | null;
  reason: QueueReason;
  submittedAt: Date;
  version: number;
};

export type BlindReview = {
  applicationId: string;
  candidateCode: string;
  version: number;
  redactedCv: string;
  eligibility: { eligible: boolean; failed: string[] };
  criteria: {
    id: string;
    labelBn: string;
    labelEn: string;
    rating: number;
    evidence: string[];
    reason: string;
  }[];
  fitScore: number | null;
  aiBand: Band | null;
  injectionFlag: boolean;
};

export type ReviewDecision = {
  applicationId: string;
  outcome: 'advance' | 'decline';
  reason: string;
  expectedVersion: number;
};

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getConfigVersion' | 'getJobTitles'>;
  screening: ScreeningReader;
  /** One query for the list rows; `screening` is the full read for the detail page. */
  summaries: ScreeningSummaries;
  assessment: AssessmentBandReader;
  emailOf: (userId: string) => Promise<string | null>;
  appUrl: string;
};

const REVIEWERS = ['hr_recruiter', 'hr_admin'] as const;
export const isUuid = (v: string) => z.uuid().safeParse(v).success;
const MAX_LIMIT = 100;

export const candidateCode = (applicationId: string) =>
  'C-' + createHash('sha256').update(applicationId).digest('hex').slice(0, 4).toUpperCase();

function reviewer(user: SessionUser): Result<SessionUser> {
  const staff = requireStaff(user);
  return staff.ok ? requireRole(staff.value, REVIEWERS) : staff;
}

export const encode = (d: Date, id: string) => Buffer.from(`${d.toISOString()}|${id}`).toString('base64url');
export function decode(cursor: string): { at: Date; id: string } | null {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const at = new Date(iso ?? '');
  return id && isUuid(id) && !Number.isNaN(at.getTime()) ? { at, id } : null;
}

// Explicit allow-lists: a new column on any source row cannot reach the blind DTO by accident.
const toEligibility = (raw: unknown): BlindReview['eligibility'] => {
  const e = (raw ?? {}) as { eligible?: unknown; failed?: unknown };
  const failed = Array.isArray(e.failed) ? e.failed.filter((f): f is string => typeof f === 'string') : [];
  return { eligible: e.eligible === true, failed };
};

function toCriteria(
  raw: unknown,
  labels: Map<string, { labelBn: string; labelEn: string }>,
): BlindReview['criteria'] {
  if (!Array.isArray(raw)) return [];
  return raw.map((c: { id?: unknown; rating?: unknown; evidence?: unknown; reason?: unknown }) => {
    const id = String(c.id);
    return {
      id,
      labelBn: labels.get(id)?.labelBn ?? id,
      labelEn: labels.get(id)?.labelEn ?? id,
      rating: Number(c.rating),
      evidence: Array.isArray(c.evidence) ? c.evidence.map(String) : [],
      reason: String(c.reason ?? ''),
    };
  });
}

export function staffQueue(deps: Deps) {
  async function listReviewQueue(
    user: SessionUser,
    filter: { jobId?: string; cursor?: string; limit?: number },
  ): Promise<Result<{ data: BlindQueueItem[]; nextCursor: string | null }>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    if (filter.jobId !== undefined && !isUuid(filter.jobId))
      return err(new DomainError('validation_failed', 'jobId must be a UUID'));
    const after = filter.cursor === undefined ? null : decode(filter.cursor);
    if (filter.cursor !== undefined && !after)
      return err(new DomainError('validation_failed', 'Invalid cursor'));
    // NaN would make drizzle drop the LIMIT entirely, so fall back to the default.
    const asked = Number.isFinite(filter.limit) ? filter.limit! : 20;
    const limit = Math.min(Math.max(Math.trunc(asked), 1), MAX_LIMIT);

    // No join to candidates: no personal data is ever read for the queue.
    const rows = await deps.db
      .select({
        id: applications.id,
        jobPostingId: applications.jobPostingId,
        version: applications.version,
        submittedAt: applications.submittedAt,
        changedAt: applications.statusChangedAt,
      })
      .from(applications)
      .where(
        and(
          eq(applications.status, 'screen_review'),
          filter.jobId ? eq(applications.jobPostingId, filter.jobId) : undefined,
          after
            ? or(
                gt(applications.statusChangedAt, after.at),
                and(eq(applications.statusChangedAt, after.at), gt(applications.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(asc(applications.statusChangedAt), asc(applications.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const titles = await deps.jobs.getJobTitles([...new Set(page.map((r) => r.jobPostingId))]);
    const summary = await deps.summaries(page.map((r) => r.id));
    const data: BlindQueueItem[] = [];
    for (const r of page) {
      const s = summary.get(r.id);
      data.push({
        applicationId: r.id,
        candidateCode: candidateCode(r.id),
        jobTitleBn: titles.get(r.jobPostingId)?.titleBn ?? '',
        jobTitleEn: titles.get(r.jobPostingId)?.titleEn ?? '',
        status: 'screen_review',
        aiBand: s?.aiBand ?? null,
        fitScore: s?.score ?? null,
        reason: s?.reviewReason ?? 'text_deadline',
        submittedAt: r.submittedAt,
        version: r.version,
      });
    }
    const last = page.at(-1);
    return ok({
      data,
      nextCursor: rows.length > limit && last ? encode(last.changedAt, last.id) : null,
    });
  }

  /** Jobs that currently have items waiting, for the queue's job filter. */
  async function listReviewJobs(
    user: SessionUser,
  ): Promise<Result<{ id: string; titleBn: string; titleEn: string }[]>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    const rows = await deps.db
      .selectDistinct({ id: applications.jobPostingId })
      .from(applications)
      .where(eq(applications.status, 'screen_review'));
    const titles = await deps.jobs.getJobTitles(rows.map((r) => r.id));
    return ok(
      rows
        .map((r) => ({
          id: r.id,
          titleBn: titles.get(r.id)?.titleBn ?? '',
          titleEn: titles.get(r.id)?.titleEn ?? '',
        }))
        .sort((a, b) => a.titleEn.localeCompare(b.titleEn)),
    );
  }

  async function getBlindReview(user: SessionUser, applicationId: string): Promise<Result<BlindReview>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    const notFound = err(new DomainError('not_found', 'Application not found'));
    if (!isUuid(applicationId)) return notFound;
    const [app] = await deps.db
      .select({
        status: applications.status,
        version: applications.version,
        configVersionId: applications.jobConfigVersionId,
      })
      .from(applications)
      .where(eq(applications.id, applicationId));
    if (!app || app.status !== 'screen_review') return notFound;
    const s = await deps.screening(applicationId);
    const rules = await deps.jobs.getConfigVersion(app.configVersionId);
    const labels = new Map((rules?.screeningRubric.criteria ?? []).map((c) => [c.id, c]));
    return ok({
      applicationId,
      candidateCode: candidateCode(applicationId),
      version: app.version,
      redactedCv: s?.redactedText ?? '',
      eligibility: toEligibility(s?.eligibility),
      criteria: toCriteria(s?.reasons, labels),
      fitScore: s?.fitScore ?? null,
      aiBand: s?.aiBand ?? null,
      injectionFlag: s?.injectionFlag ?? false,
    });
  }

  async function decideReview(
    user: SessionUser,
    cmd: ReviewDecision,
  ): Promise<Result<{ status: string; version: number }>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    if (!isUuid(cmd.applicationId)) return err(new DomainError('not_found', 'Application not found'));
    const reason = cmd.reason.trim();
    if (reason.length < 10)
      return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));

    const subject = await deps.db
      .select({
        status: applications.status,
        userId: candidates.userId,
        locale: candidates.preferredLocale,
        jobPostingId: applications.jobPostingId,
        configVersionId: applications.jobConfigVersionId,
      })
      .from(applications)
      .innerJoin(candidates, eq(candidates.id, applications.candidateId))
      .where(eq(applications.id, cmd.applicationId))
      .then((r) => r[0]);
    const afterAssessment = subject?.status === 'assessment_review';
    const aiBand =
      (await (afterAssessment ? deps.assessment : deps.screening)(cmd.applicationId))?.aiBand ?? undefined;
    const rules = subject && (await deps.jobs.getConfigVersion(subject.configVersionId));
    const title = subject && (await deps.jobs.getJobTitles([subject.jobPostingId])).get(subject.jobPostingId);
    const to = subject && (await deps.emailOf(subject.userId));

    try {
      return await withTx(deps.db, async (tx) => {
        // Email first (transitionInTx appends the audit entry last); a failed transition rolls it back.
        // Assessment outcomes send no email yet: the screening templates would say the wrong thing.
        if (!afterAssessment && subject && rules && title && to) {
          const loc = subject.locale as Locale;
          const base = {
            jobTitle: loc === 'bn' ? title.titleBn : title.titleEn,
            portalUrl: `${deps.appUrl}/${loc}/me/applications`,
          };
          const deadline = new Intl.DateTimeFormat(loc === 'bn' ? 'bn-BD' : 'en-GB', {
            timeZone: 'Asia/Dhaka',
            dateStyle: 'long',
          }).format(new Date(deps.clock.now().getTime() + rules.assessmentWindowDays * 86_400_000));
          await deps.notify.enqueueEmail(tx, {
            to,
            template: cmd.outcome === 'advance' ? 'screening_advance' : 'screening_decline',
            locale: loc,
            data: cmd.outcome === 'advance' ? { ...base, deadline } : base,
            idempotencyKey: `review_${cmd.outcome}:${cmd.applicationId}`,
          });
        }
        const r = await transitionInTx({ ...deps, guards: NO_GUARDS }, tx, {
          applicationId: cmd.applicationId,
          event: afterAssessment
            ? cmd.outcome === 'advance'
              ? 'review_assessment_advance'
              : 'review_assessment_decline'
            : cmd.outcome === 'advance'
              ? 'review_advance'
              : 'review_decline',
          actor: { type: 'human', id: user.id },
          expectedVersion: cmd.expectedVersion,
          reason,
          decision: { stage: afterAssessment ? 'assessment' : 'screening', outcome: cmd.outcome, aiBand },
        });
        if (!r.ok) throw r.error;
        return ok(r.value);
      });
    } catch (e) {
      if (e instanceof DomainError) return err(e);
      throw e;
    }
  }

  return { listReviewQueue, listReviewJobs, getBlindReview, decideReview };
}
