import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../_guard';

export default async function QueuePage({ params, searchParams }: PageProps<'/[locale]/staff/queue'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const cursor = (await searchParams).cursor;
  const [t, format, result] = await Promise.all([
    getTranslations('staff.queue'),
    getFormatter(),
    getContainer().staffQueue.listReviewQueue(user, {
      cursor: typeof cursor === 'string' ? cursor : undefined,
    }),
  ]);
  if (!result.ok) return <p role="alert">{t('forbidden')}</p>;
  const { data, nextCursor } = result.value;
  const bandTone = { advance: 'advance', borderline: 'borderline', decline: 'decline' } as const;
  const tb = await getTranslations('staff.review.band');
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {data.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={data}
          rowKey={(r) => r.applicationId}
          columns={[
            { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
            { key: 'job', header: t('col.job'), cell: (r) => r.jobTitle },
            {
              key: 'band',
              header: t('col.band'),
              cell: (r) =>
                r.aiBand ? <StatusBadge tone={bandTone[r.aiBand]} label={tb(r.aiBand)} /> : t('none'),
            },
            {
              key: 'score',
              header: t('col.score'),
              cell: (r) => (r.fitScore === null ? t('none') : format.number(r.fitScore)),
            },
            { key: 'reason', header: t('col.reason'), cell: (r) => t(`reason.${r.reason}`) },
            {
              key: 'submitted',
              header: t('col.submitted'),
              cell: (r) => format.dateTime(r.submittedAt, { dateStyle: 'medium' }),
            },
            {
              key: 'open',
              header: t('col.open'),
              cell: (r) => (
                <Link
                  href={`/${locale}/staff/queue/${r.applicationId}`}
                  className="inline-flex min-h-11 items-center text-primary underline"
                >
                  {t('open', { code: r.candidateCode })}
                </Link>
              ),
            },
          ]}
        />
      )}
      {nextCursor ? (
        <div className="mt-4">
          <ButtonLink
            variant="secondary"
            href={`/${locale}/staff/queue?cursor=${encodeURIComponent(nextCursor)}`}
          >
            {t('more')}
          </ButtonLink>
        </div>
      ) : null}
    </>
  );
}
