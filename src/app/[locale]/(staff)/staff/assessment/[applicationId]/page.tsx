import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../../_guard';
import { DecisionActions } from '../../queue/[applicationId]/DecisionActions';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('staff.assessment.title');

export default async function AssessmentReviewPage({
  params,
}: PageProps<'/[locale]/staff/assessment/[applicationId]'>) {
  const { locale: l, applicationId } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, tr, tb, format, result] = await Promise.all([
    getTranslations('staff.assessment'),
    getTranslations('staff.review'),
    getTranslations('staff.review.band'),
    getFormatter(),
    getContainer().assessmentQueue.getBlindReview(user, applicationId),
  ]);
  if (!result.ok) {
    if (result.error.code === 'not_found') notFound();
    return <p role="alert">{tr('errorForbidden')}</p>;
  }
  const r = result.value;
  const tone = { advance: 'advance', borderline: 'borderline', decline: 'decline' } as const;
  return (
    <>
      <Link href={`/${locale}/staff/assessment`} className="text-body-sm text-primary underline">
        ← {tr('back')}
      </Link>
      <div className="mt-3 grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section className="rounded-md border border-border bg-surface p-5">
          <h1 className="text-h1 font-bold">{tr('title', { code: r.candidateCode })}</h1>
          <p className="mt-2 text-caption font-medium text-primary">{tr('blindNote')}</p>
          <p className="mt-2 text-muted-foreground">{t('transcriptNote')}</p>
          {r.stages.map((s) => (
            <div key={s.stage} className="mt-6">
              <h2 className="text-h3 font-semibold">{t('stage', { n: s.stage })}</h2>
              <p className="mt-1">
                {s.score === null ? t('scoreMissing') : t('stageScore', { score: format.number(s.score) })}
              </p>
              {s.stage > 1 ? (
                <p className="mt-1">
                  {t('integrity', {
                    pastes: format.number(s.integrity.pastes),
                    tabSwitches: format.number(s.integrity.tabSwitches),
                  })}
                </p>
              ) : null}
              {s.answers.map((a, i) => (
                <div key={i} className="mt-3 rounded-sm border border-border bg-background p-3">
                  <p className="font-medium">{locale === 'bn' ? a.questionBn : a.questionEn}</p>
                  <p className="mt-2 whitespace-pre-wrap">{a.text ?? t('noAnswer')}</p>
                </div>
              ))}
            </div>
          ))}
        </section>
        <div className="flex flex-col gap-4">
          <section className="rounded-md border border-border bg-surface p-5">
            <h2 className="text-h2 font-semibold">{t('summary')}</h2>
            <p className="mt-2 font-medium">
              {r.combined === null
                ? t('scoreMissing')
                : t('combinedScore', { score: format.number(r.combined) })}
            </p>
            {r.aiBand ? (
              <p className="mt-2 flex items-center gap-2">
                {tr('aiBand')}: <StatusBadge tone={tone[r.aiBand]} label={tb(r.aiBand)} />
              </p>
            ) : null}
            {r.reviewReason ? <p className="mt-2">{t(`reason.${r.reviewReason}`)}</p> : null}
          </section>
          <DecisionActions applicationId={r.applicationId} code={r.candidateCode} version={r.version} />
        </div>
      </div>
    </>
  );
}
