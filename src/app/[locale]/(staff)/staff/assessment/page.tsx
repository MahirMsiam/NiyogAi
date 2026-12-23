import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.assessment.title');

export default async function AssessmentQueuePage({ params }: PageProps<'/[locale]/staff/assessment'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, tq, tb, format, result] = await Promise.all([
    getTranslations('staff.assessment'),
    getTranslations('staff.queue'),
    getTranslations('staff.review.band'),
    getFormatter(),
    getContainer().assessmentQueue.listReviewQueue(user),
  ]);
  if (!result.ok) return <p role="alert">{tq('forbidden')}</p>;
  const tone = { advance: 'advance', borderline: 'borderline', decline: 'decline' } as const;
  return (
    <>
      <StaffTabs locale={locale} current="assessment" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{tq('intro')}</p>
      {result.value.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={result.value}
          rowKey={(r) => r.applicationId}
          columns={[
            { key: 'code', header: tq('col.code'), cell: (r) => r.candidateCode },
            {
              key: 'job',
              header: tq('col.job'),
              cell: (r) => (locale === 'bn' ? r.jobTitleBn : r.jobTitleEn),
            },
            {
              key: 'band',
              header: tq('col.band'),
              cell: (r) =>
                r.aiBand ? <StatusBadge tone={tone[r.aiBand]} label={tb(r.aiBand)} /> : tq('none'),
            },
            {
              key: 'score',
              header: t('combined'),
              cell: (r) => (r.fitScore === null ? tq('none') : format.number(r.fitScore)),
            },
            { key: 'reason', header: tq('col.reason'), cell: (r) => t(`reason.${r.reason}`) },
            {
              key: 'open',
              header: tq('col.open'),
              cell: (r) => (
                <Link
                  href={`/${locale}/staff/assessment/${r.applicationId}`}
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  {tq('open', { code: r.candidateCode })}
                </Link>
              ),
            },
          ]}
        />
      )}
    </>
  );
}
