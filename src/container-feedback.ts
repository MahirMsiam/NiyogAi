import type { Evaluation, FeedbackReport, FeedbackStage } from '@/modules/evaluation';
import type { VivaFeedback, VivaReport } from '@/modules/scheduling';
import type { Result } from '@/shared/kernel';

export type CandidateFeedback =
  | { kind: 'declined'; stage: FeedbackStage; report: FeedbackReport; createdAt: Date }
  | { kind: 'not_selected' | 'lapsed'; report: VivaReport; createdAt: Date };

/** One candidate read over both report sources; the newer report wins, a real error is never hidden. */
export function composeFeedback(
  declined: Pick<Evaluation['feedback'], 'getForUser'>,
  viva: Pick<VivaFeedback, 'getForUser'>,
) {
  return {
    async getForUser(userId: string, applicationId: string): Promise<Result<CandidateFeedback>> {
      const [d, v] = await Promise.all([
        declined.getForUser(userId, applicationId),
        viva.getForUser(userId, applicationId),
      ]);
      if (!d.ok && d.error.code !== 'not_found') return d;
      if (!v.ok && v.error.code !== 'not_found') return v;
      const a: CandidateFeedback | null = d.ok ? { kind: 'declined', ...d.value } : null;
      const b: CandidateFeedback | null = v.ok ? v.value : null;
      if (a && b) return { ok: true, value: b.createdAt > a.createdAt ? b : a };
      const one = a ?? b;
      return one ? { ok: true, value: one } : (d as Result<never>);
    },
  };
}
