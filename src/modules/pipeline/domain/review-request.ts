import { DomainError, err, ok, type Result } from '@/shared/kernel';

export const REVIEW_WINDOW_MS = 7 * 86_400_000;

export type DeclineDecision = { stage: string; actorType: string; decidedAt: Date };

/** DEC-04: only an automated decline, and only for 7 days (day 7 itself is too late). */
export function checkReviewable(
  latest: DeclineDecision | undefined,
  now: Date,
): Result<{ stage: 'screening' | 'assessment' }> {
  if (!latest || latest.actorType !== 'system')
    return err(new DomainError('conflict', 'Only an automated decline can be reviewed'));
  if (latest.stage !== 'screening' && latest.stage !== 'assessment')
    return err(new DomainError('conflict', 'This decision cannot be reviewed'));
  if (now.getTime() - latest.decidedAt.getTime() >= REVIEW_WINDOW_MS)
    return err(new DomainError('conflict', 'The 7-day review window has closed'));
  return ok({ stage: latest.stage });
}
