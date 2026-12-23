import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { DocumentActions } from './DocumentActions';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.documents.title');

export default async function StaffDocumentsPage({ params }: PageProps<'/[locale]/staff/documents'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, format, list] = await Promise.all([
    getTranslations('staff.documents'),
    getFormatter(),
    getContainer().onboarding.review.list(user),
  ]);
  if (!list.ok)
    return (
      <>
        <StaffTabs locale={locale} current="documents" />
        <p role="alert">{t('forbidden')}</p>
      </>
    );
  type Row = (typeof list.value)[number];
  const detail = (r: Row) =>
    r.type === 'nid'
      ? t('nid', { digits: r.nidLast4 ?? '' })
      : t('certificate', { title: String(r.claim.title ?? ''), year: String(r.claim.year ?? '') });
  return (
    <>
      <StaffTabs locale={locale} current="documents" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {list.value.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={list.value}
          rowKey={(r) => r.id}
          columns={[
            { key: 'employee', header: t('col.employee'), cell: (r) => r.employeeName },
            { key: 'document', header: t('col.document'), cell: detail },
            {
              key: 'outcome',
              header: t('col.outcome'),
              cell: (r) =>
                r.outcome === 'mismatch' || r.outcome === 'unreadable' ? t(`outcome.${r.outcome}`) : '',
            },
            {
              key: 'uploaded',
              header: t('col.uploaded'),
              cell: (r) => format.dateTime(r.createdAt, { dateStyle: 'medium', timeZone: 'Asia/Dhaka' }),
            },
            {
              key: 'actions',
              header: t('col.actions'),
              cell: (r) => <DocumentActions id={r.id} label={`${r.employeeName} ${detail(r)}`} />,
            },
          ]}
        />
      )}
    </>
  );
}
