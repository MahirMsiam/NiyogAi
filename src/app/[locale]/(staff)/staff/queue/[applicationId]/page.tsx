import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { ReviewPanel } from '@/ui/ReviewPanel';
import { ScoreBreakdown } from '@/ui/ScoreBreakdown';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../../_guard';
import { DecisionActions } from './DecisionActions';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('staff.queue.title');

export default async function ReviewPage({ params }: PageProps<'/[locale]/staff/queue/[applicationId]'>) {
  const { locale: l, applicationId } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, tb, format, result] = await Promise.all([
    getTranslations('staff.review'),
    getTranslations('staff.review.band'),
    getFormatter(),
    getContainer().staffQueue.getBlindReview(user, applicationId),
  ]);
  if (!result.ok) {
    if (result.error.code === 'not_found') notFound();
    return <p role="alert">{t('errorForbidden')}</p>;
  }
  const r = result.value;
  const rules = r.eligibility.failed.map((f) => t(`rule.${f as 'min_education'}`)).join(', ');
  const tone = { advance: 'advance', borderline: 'borderline', decline: 'decline' } as const;
  return (
    <>
      <Link href={`/${locale}/staff/queue`} className="text-body-sm text-primary underline">
        ← {t('back')}
      </Link>
      <div className="mt-3 grid gap-6 lg:grid-cols-[3fr_2fr]">
        <ReviewPanel
          title={t('title', { code: r.candidateCode })}
          blindNote={t('blindNote')}
          cvHeading={t('cv')}
          cv={r.redactedCv}
        >
          {r.injectionFlag ? (
            <p role="alert" className="mt-4 rounded-md border border-warning bg-warning-soft p-3">
              {t('injection')}
            </p>
          ) : null}
          <h2 className="mt-6 text-h3 font-semibold">{t('eligibility')}</h2>
          <p className="mt-1">{r.eligibility.eligible ? t('eligible') : t('notEligible', { rules })}</p>
        </ReviewPanel>
        <div className="flex flex-col gap-4">
          <section className="rounded-md border border-border bg-surface p-5">
            <h2 className="text-h2 font-semibold">{t('criteria')}</h2>
            <p className="mt-2 font-medium">
              {r.fitScore === null ? t('scoreMissing') : t('score', { score: format.number(r.fitScore) })}
            </p>
            {r.aiBand ? (
              <p className="mt-2 flex items-center gap-2">
                {t('aiBand')}:
                <StatusBadge tone={tone[r.aiBand]} label={tb(r.aiBand)} />
              </p>
            ) : null}
            <div className="mt-4">
              <ScoreBreakdown
                labels={{ evidence: t('evidence'), noEvidence: t('noEvidence') }}
                items={r.criteria.map((c) => ({
                  id: c.id,
                  label: locale === 'bn' ? c.labelBn : c.labelEn,
                  ratingText: `${format.number(c.rating)} / ${format.number(4)}`,
                  percent: (c.rating / 4) * 100,
                  evidence: c.evidence,
                  reason: c.reason,
                }))}
              />
            </div>
          </section>
          <DecisionActions applicationId={r.applicationId} code={r.candidateCode} version={r.version} />
        </div>
      </div>
    </>
  );
}
