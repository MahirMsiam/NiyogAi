import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.accommodations.title');

export default async function AccommodationsPage({ params }: PageProps<'/[locale]/staff/accommodations'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, tq, format, result] = await Promise.all([
    getTranslations('staff.accommodations'),
    getTranslations('staff.queue'),
    getFormatter(),
    getContainer().accommodations.listPending(user),
  ]);
  if (!result.ok) return <p role="alert">{tq('forbidden')}</p>;
  return (
    <>
      <StaffTabs locale={locale} current="accommodations" />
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
            { key: 'code', header: tq('col.code'), cell: (r) => r.candidateCode },
            {
              key: 'job',
              header: tq('col.job'),
              cell: (r) => (locale === 'bn' ? r.jobTitleBn : r.jobTitleEn),
            },
            {
              key: 'requested',
              header: t('requested'),
              cell: (r) => format.dateTime(r.requestedAt, { dateStyle: 'medium' }),
            },
            {
              key: 'open',
              header: tq('col.open'),
              cell: (r) => (
                <Link
                  href={`/${locale}/staff/accommodations/${r.id}`}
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
