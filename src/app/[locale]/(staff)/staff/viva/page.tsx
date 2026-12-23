import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isUuid } from '@/modules/pipeline';
import type { Locale } from '@/shared/kernel';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { Input } from '@/ui/Input';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { CreateSlotForm } from './CreateSlotForm';
import { pageTitle } from '../../../_title';

const isHr = (role: string) => role === 'hr_recruiter' || role === 'hr_admin';

export const generateMetadata = pageTitle('staff.viva.title');

export default async function VivaListPage({ params, searchParams }: PageProps<'/[locale]/staff/viva'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const sp = await searchParams;
  const jobId = typeof sp.jobId === 'string' && isUuid(sp.jobId) ? sp.jobId : undefined;
  const { scheduling } = getContainer();
  const hr = isHr(user.role);
  const [t, format, mine, slots] = await Promise.all([
    getTranslations('staff.viva'),
    getFormatter(),
    scheduling.views.myVivas(user),
    hr && jobId ? scheduling.slots.list(user, { jobPostingId: jobId }) : null,
  ]);
  if (!mine.ok) return <p role="alert">{t('forbidden')}</p>;
  const when = (d: Date) =>
    format.dateTime(d, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
  const where = (s: { location: string; room: string }) =>
    t('location', { location: s.location, room: s.room });
  return (
    <>
      <StaffTabs locale={locale} current="viva" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <h2 className="mb-3 text-h2 font-semibold">{t('mineTitle')}</h2>
      {mine.value.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={mine.value}
          rowKey={(r) => r.bookingId}
          columns={[
            { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
            { key: 'when', header: t('col.when'), cell: (r) => when(r.slot.startsAt) },
            { key: 'where', header: t('col.where'), cell: (r) => where(r.slot) },
            {
              key: 'status',
              header: t('col.status'),
              cell: (r) => t(`status.${r.status as 'active' | 'completed' | 'no_show' | 'cancelled'}`),
            },
            {
              key: 'open',
              header: t('col.open'),
              cell: (r) => (
                <Link
                  href={`/${locale}/staff/viva/${r.bookingId}`}
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  {t('open', { code: r.candidateCode })}
                </Link>
              ),
            },
          ]}
        />
      )}
      {hr ? (
        <section className="mt-10">
          <h2 className="mb-3 text-h2 font-semibold">{t('slotsTitle')}</h2>
          <form method="get" className="mb-6 flex max-w-xl items-end gap-3">
            <Input id="jobId" label={t('jobFilter')} helper={t('jobHelp')} defaultValue={jobId ?? ''} />
            <Button type="submit" variant="secondary">
              {t('filter')}
            </Button>
          </form>
          {slots?.ok ? (
            slots.value.length === 0 ? (
              <EmptyState message={t('slotsEmpty')} />
            ) : (
              <DataTable
                caption={t('slotsCaption')}
                rows={slots.value}
                rowKey={(s) => s.id}
                columns={[
                  { key: 'when', header: t('col.when'), cell: (s) => when(s.startsAt) },
                  { key: 'where', header: t('col.where'), cell: (s) => where(s) },
                  { key: 'booked', header: t('col.booked'), cell: (s) => (s.bookedBy ? t('yes') : t('no')) },
                ]}
              />
            )
          ) : null}
          <h3 className="mb-3 mt-8 text-h3 font-semibold">{t('createTitle')}</h3>
          <CreateSlotForm jobPostingId={jobId ?? ''} />
        </section>
      ) : null}
    </>
  );
}
