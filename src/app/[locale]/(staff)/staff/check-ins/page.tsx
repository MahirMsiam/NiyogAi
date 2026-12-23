import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.checkins.title');

export default async function StaffCheckInsPage({ params }: PageProps<'/[locale]/staff/check-ins'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, format, list] = await Promise.all([
    getTranslations('staff.checkins'),
    getFormatter(),
    getContainer().onboarding.checkIns.listForStaff(user, { band: 'high' }),
  ]);
  if (!list.ok)
    return (
      <>
        <StaffTabs locale={locale} current="check-ins" />
        <p role="alert">{t('forbidden')}</p>
      </>
    );
  return (
    <>
      <StaffTabs locale={locale} current="check-ins" />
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
            { key: 'day', header: t('col.day'), cell: (r) => t('day', { day: r.day }) },
            {
              key: 'band',
              header: t('col.band'),
              cell: () => <StatusBadge tone="action" label={t('band.high')} />,
            },
            {
              key: 'answered',
              header: t('col.answered'),
              cell: (r) => format.dateTime(r.answeredAt, { dateStyle: 'medium', timeZone: 'Asia/Dhaka' }),
            },
          ]}
        />
      )}
    </>
  );
}
