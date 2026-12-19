import { asc, eq } from 'drizzle-orm';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { Jobs } from '@/modules/jobs';
import type { Db } from '@/shared/db/client';
import { DomainError, err, ok, type Band, type Result } from '@/shared/kernel';
import { applications } from '../infrastructure/schema';
import { candidateCode, isUuid, type BlindQueueItem } from './staff-queue';

export type AssessmentReviewReason =
  'borderline' | 'shadow_mode' | 'ai_unavailable' | 'incomplete' | 'decline_paused';

/** What the evaluation module stored of an assessment; its text is already redacted. */
export type AssessmentView = {
  combined: number | null;
  aiBand: Band | null;
  reviewReason: AssessmentReviewReason | null;
  stages: {
    stage: 1 | 2 | 3;
    score: number | null;
    integrity: { pastes: number; tabSwitches: number };
    answers: { questionBn: string; questionEn: string; text: string | null }[];
  }[];
};
export type AssessmentReader = (applicationId: string) => Promise<AssessmentView | null>;

export type BlindAssessmentItem = Omit<BlindQueueItem, 'status' | 'reason'> & {
  status: 'assessment_review';
  reason: AssessmentReviewReason;
};
export type BlindAssessmentReview = AssessmentView & {
  applicationId: string;
  candidateCode: string;
  version: number;
};

export type AssessmentSummaries = (
  ids: string[],
) => Promise<
  Map<string, { aiBand: Band | null; score: number | null; reviewReason: AssessmentReviewReason | null }>
>;

type Deps = {
  db: Db;
  jobs: Pick<Jobs, 'getJobTitles'>;
  assessment: AssessmentReader;
  /** One query for the list rows; `assessment` is the full read for the detail page. */
  summaries: AssessmentSummaries;
};

const REVIEWERS = ['hr_recruiter', 'hr_admin'] as const;
const notFound = () => err(new DomainError('not_found', 'Application not found'));

function reviewer(user: SessionUser): Result<SessionUser> {
  const staff = requireStaff(user);
  return staff.ok ? requireRole(staff.value, REVIEWERS) : staff;
}

/** Applications waiting for a person's decision after the assessment. Blind: no personal data is read. */
export function assessmentQueue(deps: Deps) {
  async function listReviewQueue(
    user: SessionUser,
    filter: { limit?: number } = {},
  ): Promise<Result<BlindAssessmentItem[]>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    const asked = Number.isFinite(filter.limit) ? filter.limit! : 50;
    const rows = await deps.db
      .select({
        id: applications.id,
        jobPostingId: applications.jobPostingId,
        version: applications.version,
        submittedAt: applications.submittedAt,
      })
      .from(applications)
      .where(eq(applications.status, 'assessment_review'))
      .orderBy(asc(applications.statusChangedAt), asc(applications.id))
      .limit(Math.min(Math.max(Math.trunc(asked), 1), 100));
    const titles = await deps.jobs.getJobTitles([...new Set(rows.map((r) => r.jobPostingId))]);
    const summary = await deps.summaries(rows.map((r) => r.id));
    const data: BlindAssessmentItem[] = [];
    for (const r of rows) {
      const a = summary.get(r.id);
      data.push({
        applicationId: r.id,
        candidateCode: candidateCode(r.id),
        jobTitleBn: titles.get(r.jobPostingId)?.titleBn ?? '',
        jobTitleEn: titles.get(r.jobPostingId)?.titleEn ?? '',
        status: 'assessment_review',
        aiBand: a?.aiBand ?? null,
        fitScore: a?.score ?? null,
        reason: a?.reviewReason ?? 'shadow_mode',
        submittedAt: r.submittedAt,
        version: r.version,
      });
    }
    return ok(data);
  }

  async function getBlindReview(
    user: SessionUser,
    applicationId: string,
  ): Promise<Result<BlindAssessmentReview>> {
    const allowed = reviewer(user);
    if (!allowed.ok) return allowed;
    if (!isUuid(applicationId)) return notFound();
    const [app] = await deps.db
      .select({ status: applications.status, version: applications.version })
      .from(applications)
      .where(eq(applications.id, applicationId));
    if (!app || app.status !== 'assessment_review') return notFound();
    const a = await deps.assessment(applicationId);
    return ok({
      applicationId,
      candidateCode: candidateCode(applicationId),
      version: app.version,
      combined: a?.combined ?? null,
      aiBand: a?.aiBand ?? null,
      reviewReason: a?.reviewReason ?? null,
      stages: a?.stages ?? [],
    });
  }

  return { listReviewQueue, getBlindReview };
}
