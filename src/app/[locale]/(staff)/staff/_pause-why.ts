import type { useTranslations } from 'next-intl';
import { z } from 'zod';
import type { PauseStage, PauseView } from '@/modules/trust';

// The metric is stored JSON: anything that does not match falls back to the cause label.
const impact = z.object({
  dimension: z.enum(['gender', 'division', 'university_type']),
  ratio: z.number(),
  limit: z.number(),
});
const agreement = z.object({ samples: z.number(), agreeing: z.number() });

export function pauseWhy(
  t: ReturnType<typeof useTranslations<'staff.pauses'>>,
  pause: Pick<PauseView, 'reason' | 'metric'>,
): string {
  if (pause.reason === 'adverse_impact') {
    const m = impact.safeParse(pause.metric);
    if (m.success)
      return t('why.adverse_impact', { ...m.data, dimension: t(`dimension.${m.data.dimension}`) });
  } else {
    const m = agreement.safeParse(pause.metric);
    if (m.success) return t('why.audit_agreement', m.data);
  }
  return t(`cause.${pause.reason}`);
}

/** One active pause per cause, so two active rows on a stage mean both causes hold its declines. */
export function stagesPausedTwice(rows: Pick<PauseView, 'stage' | 'liftedAt'>[]): PauseStage[] {
  const active = rows.filter((r) => !r.liftedAt).map((r) => r.stage);
  return [...new Set(active.filter((stage, i) => active.indexOf(stage) !== i))];
}
