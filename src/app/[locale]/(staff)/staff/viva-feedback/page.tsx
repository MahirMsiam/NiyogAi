import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { VivaReport } from '@/modules/scheduling';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { ReleaseButton } from './ReleaseButton';
import { pageTitle } from '../../../_title';

const text = (r: VivaReport) =>
  r.kind === 'lapsed' ? r.notice : [r.opening, ...r.criteria.map((c) => c.text), r.closing].join(' ');

export const generateMetadata = pageTitle('staff.vivaFeedback.title');

export default async function VivaFeedbackPage({ params }: PageProps<'/[locale]/staff/viva-feedback'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const t = await getTranslations('staff.vivaFeedback');
  const drafts = await getContainer().scheduling.vivaFeedback.listDrafts(user);
  return (
    <>
      <StaffTabs locale={locale} current="viva-feedback" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      {!drafts.ok ? (
        <p role="alert" className="mt-4">
          {t('forbidden')}
        </p>
      ) : (
        <>
          <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
          {drafts.value.length === 0 ? (
            <EmptyState message={t('empty')} />
          ) : (
            <DataTable
              caption={t('caption')}
              rows={drafts.value}
              rowKey={(r) => r.applicationId}
              columns={[
                { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
                { key: 'job', header: t('col.job'), cell: (r) => r.jobTitle },
                { key: 'kind', header: t('col.kind'), cell: (r) => t(`kind.${r.report.kind}`) },
                { key: 'report', header: t('col.report'), cell: (r) => text(r.report) },
                {
                  key: 'action',
                  header: t('col.action'),
                  cell: (r) => <ReleaseButton applicationId={r.applicationId} code={r.candidateCode} />,
                },
              ]}
            />
          )}
        </>
      )}
    </>
  );
}
