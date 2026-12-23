import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../_guard';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.requests.title');

export default async function ReviewRequestsPage({ params }: PageProps<'/[locale]/staff/review-requests'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, format, result] = await Promise.all([
    getTranslations('staff.requests'),
    getFormatter(),
    getContainer().reviewRequests.list(user),
  ]);
  if (!result.ok) return <p role="alert">{t('forbidden')}</p>;
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {result.value.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={result.value}
          rowKey={(r) => r.id}
          columns={[
            { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
            {
              key: 'job',
              header: t('col.job'),
              cell: (r) => (locale === 'bn' ? r.jobTitleBn : r.jobTitleEn),
            },
            { key: 'stage', header: t('col.stage'), cell: (r) => t(`stage.${r.stage}`) },
            {
              key: 'requested',
              header: t('col.requested'),
              cell: (r) => format.dateTime(r.requestedAt, { dateStyle: 'medium' }),
            },
            {
              key: 'open',
              header: t('col.open'),
              cell: (r) => (
                <Link
                  href={`/${locale}/staff/review-requests/${r.id}`}
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  {t('open', { code: r.candidateCode })}
                </Link>
              ),
            },
          ]}
        />
      )}
    </>
  );
}
