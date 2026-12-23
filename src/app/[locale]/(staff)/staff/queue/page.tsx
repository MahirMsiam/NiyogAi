import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isUuid } from '@/modules/pipeline';
import type { Locale } from '@/shared/kernel';
import { Button, ButtonLink } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { Select } from '@/ui/Select';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.queue.title');

export default async function QueuePage({ params, searchParams }: PageProps<'/[locale]/staff/queue'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const sp = await searchParams;
  const cursor = typeof sp.cursor === 'string' ? sp.cursor : undefined;
  // A malformed jobId is ignored (unfiltered queue) instead of surfacing a misleading "forbidden".
  const jobId = typeof sp.jobId === 'string' && isUuid(sp.jobId) ? sp.jobId : undefined;
  const { staffQueue } = getContainer();
  const [t, format, result, jobsResult] = await Promise.all([
    getTranslations('staff.queue'),
    getFormatter(),
    staffQueue.listReviewQueue(user, { cursor, jobId }),
    staffQueue.listReviewJobs(user),
  ]);
  if (!result.ok || !jobsResult.ok) return <p role="alert">{t('forbidden')}</p>;
  const { data, nextCursor } = result.value;
  const title = (x: { titleBn: string; titleEn: string }) => (locale === 'bn' ? x.titleBn : x.titleEn);
  const moreQs = new URLSearchParams({ cursor: nextCursor ?? '', ...(jobId ? { jobId } : {}) });
  const bandTone = { advance: 'advance', borderline: 'borderline', decline: 'decline' } as const;
  const tb = await getTranslations('staff.review.band');
  return (
    <>
      <StaffTabs locale={locale} current="queue" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <form method="get" className="mb-6 flex items-end gap-3">
        <Select
          id="jobId"
          label={t('filterJob')}
          placeholder={t('allJobs')}
          defaultValue={jobId ?? ''}
          options={jobsResult.value.map((j) => ({ value: j.id, label: title(j) }))}
        />
        <Button type="submit" variant="secondary">
          {t('filter')}
        </Button>
      </form>
      {data.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={data}
          rowKey={(r) => r.applicationId}
          columns={[
            { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
            {
              key: 'job',
              header: t('col.job'),
              cell: (r) => title({ titleBn: r.jobTitleBn, titleEn: r.jobTitleEn }),
            },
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
          <ButtonLink variant="secondary" href={`/${locale}/staff/queue?${moreQs}`}>
            {t('more')}
          </ButtonLink>
        </div>
      ) : null}
    </>
  );
}
