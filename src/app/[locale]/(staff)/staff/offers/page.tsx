import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { DraftOfferForm } from './DraftOfferForm';
import { OfferRowActions } from './OfferRowActions';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.offers.title');

export default async function StaffOffersPage({ params }: PageProps<'/[locale]/staff/offers'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, format, list] = await Promise.all([
    getTranslations('staff.offers'),
    getFormatter(),
    getContainer().onboarding.offers.list(user),
  ]);
  if (!list.ok)
    return (
      <>
        <StaffTabs locale={locale} current="offers" />
        <p role="alert">{t('forbidden')}</p>
      </>
    );
  const { waitingForDraft, waitingForApproval, approved } = list.value;
  const date = (d: Date) => format.dateTime(d, { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });
  const title = (r: { jobTitleEn: string; jobTitleBn: string }) =>
    locale === 'bn' ? r.jobTitleBn : r.jobTitleEn;
  const offerCols = (canApprove: boolean) => [
    { key: 'code', header: t('col.code'), cell: (r: (typeof approved)[number]) => r.candidateCode },
    { key: 'name', header: t('col.name'), cell: (r: (typeof approved)[number]) => r.fullName },
    {
      key: 'salary',
      header: t('col.salary'),
      cell: (r: (typeof approved)[number]) => format.number(r.salary),
    },
    { key: 'joining', header: t('col.joining'), cell: (r: (typeof approved)[number]) => r.joiningDate },
    {
      key: 'expires',
      header: t('col.expires'),
      cell: (r: (typeof approved)[number]) => (r.expiresAt ? date(r.expiresAt) : ''),
    },
    {
      key: 'actions',
      header: t('col.actions'),
      cell: (r: (typeof approved)[number]) => (
        <OfferRowActions
          offerId={r.id}
          version={r.version}
          code={r.candidateCode}
          // Hiding is only a convenience: the service refuses an approval by the drafter or a non-admin.
          canApprove={canApprove && user.role === 'hr_admin' && r.draftedBy !== user.id}
          ownDraft={canApprove && r.draftedBy === user.id}
        />
      ),
    },
  ];
  return (
    <>
      <StaffTabs locale={locale} current="offers" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>

      <section aria-labelledby="g-waiting">
        <h2 id="g-waiting" className="mb-3 text-h2 font-semibold">
          {t('groupWaiting')}
        </h2>
        {waitingForDraft.length === 0 ? (
          <EmptyState message={t('empty')} />
        ) : (
          <DataTable
            caption={t('captionWaiting')}
            rows={waitingForDraft}
            rowKey={(r) => r.applicationId}
            columns={[
              { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
              { key: 'name', header: t('col.name'), cell: (r) => r.fullName },
              { key: 'job', header: t('col.job'), cell: (r) => title(r) },
            ]}
          />
        )}
        <h3 className="mb-3 mt-8 text-h3 font-semibold">{t('draftTitle')}</h3>
        <DraftOfferForm
          candidates={waitingForDraft.map((r) => ({
            value: r.applicationId,
            label: `${r.candidateCode} ${r.fullName} (${title(r)})`,
          }))}
        />
      </section>

      <section aria-labelledby="g-approval" className="mt-10">
        <h2 id="g-approval" className="mb-3 text-h2 font-semibold">
          {t('groupApproval')}
        </h2>
        {waitingForApproval.length === 0 ? (
          <EmptyState message={t('empty')} />
        ) : (
          <DataTable
            caption={t('captionApproval')}
            rows={waitingForApproval}
            rowKey={(r) => r.id}
            columns={offerCols(true)}
          />
        )}
      </section>

      <section aria-labelledby="g-approved" className="mt-10">
        <h2 id="g-approved" className="mb-3 text-h2 font-semibold">
          {t('groupApproved')}
        </h2>
        {approved.length === 0 ? (
          <EmptyState message={t('empty')} />
        ) : (
          <DataTable
            caption={t('captionApproved')}
            rows={approved}
            rowKey={(r) => r.id}
            columns={offerCols(false)}
          />
        )}
      </section>
    </>
  );
}
