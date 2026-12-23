import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isUuid } from '@/modules/pipeline';
import type { Locale } from '@/shared/kernel';
import { Button, ButtonLink } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { Select } from '@/ui/Select';
import { staffUser } from '../../_guard';
import { StaffTabs } from '../../_tabs';
import { pageTitle } from '../../../../_title';

const STAGES = ['screening', 'assessment'] as const;
const OUTCOMES = ['advance', 'decline'] as const;

export const generateMetadata = pageTitle('staff.overrides.title');

export default async function OverridesPage({
  params,
  searchParams,
}: PageProps<'/[locale]/staff/dashboard/overrides'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const sp = await searchParams;
  // Malformed values are ignored, as on the queue page.
  const jobId = typeof sp.jobId === 'string' && isUuid(sp.jobId) ? sp.jobId : undefined;
  const stage = STAGES.find((s) => s === sp.stage);
  const outcome = OUTCOMES.find((o) => o === sp.outcome);
  const cursor = typeof sp.cursor === 'string' ? sp.cursor : undefined;
  const filter = {
    ...(jobId && { jobId }),
    ...(stage && { stage }),
    ...(outcome && { outcome }),
  };
  const c = getContainer();
  const list = async () => {
    const r = await c.oversight.overrides(user, { ...filter, ...(cursor && { cursor }) });
    // The filters are already valid, so only the cursor can fail validation: start from the first page.
    return !r.ok && cursor && r.error.code === 'validation_failed' ? c.oversight.overrides(user, filter) : r;
  };
  const [t, tb, format, result, jobsResult, linked] = await Promise.all([
    getTranslations('staff.overrides'),
    getTranslations('staff.review.band'),
    getFormatter(),
    list(),
    c.analytics.jobsWithApplications(user),
    c.jobs.getJobTitles(jobId ? [jobId] : []),
  ]);
  if (!result.ok || !jobsResult.ok) return <p role="alert">{t('forbidden')}</p>;
  const { data, nextCursor } = result.value;
  const title = (x: { titleBn: string; titleEn: string }) => (locale === 'bn' ? x.titleBn : x.titleEn);
  const jobs = jobsResult.value;
  // The list holds only jobs with applications; a linked one without any must not show as "All".
  const linkedTitle = jobId && !jobs.some((j) => j.id === jobId) ? linked.get(jobId) : undefined;
  const options = linkedTitle ? [{ id: jobId!, ...linkedTitle }, ...jobs] : jobs;
  const moreQs = new URLSearchParams({ ...filter, cursor: nextCursor ?? '' });
  return (
    <>
      <StaffTabs locale={locale} current="dashboard" />
      <Link
        href={`/${locale}/staff/dashboard`}
        className="inline-flex min-h-11 items-center text-body-sm text-primary underline"
      >
        ← {t('back')}
      </Link>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <form method="get" className="mb-6 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          id="jobId"
          label={t('job')}
          placeholder={t('all')}
          defaultValue={jobId ?? ''}
          options={options.map((j) => ({ value: j.id, label: title(j) }))}
        />
        <Select
          id="stage"
          label={t('stageLabel')}
          placeholder={t('all')}
          defaultValue={stage ?? ''}
          options={STAGES.map((s) => ({ value: s, label: t(`stage.${s}`) }))}
        />
        <Select
          id="outcome"
          label={t('outcomeLabel')}
          placeholder={t('all')}
          defaultValue={outcome ?? ''}
          options={OUTCOMES.map((o) => ({ value: o, label: t(`outcome.${o}`) }))}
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
          rowKey={(r) => r.id}
          columns={[
            { key: 'code', header: t('col.code'), cell: (r) => r.candidateCode },
            {
              key: 'job',
              header: t('col.job'),
              cell: (r) => title({ titleBn: r.jobTitleBn, titleEn: r.jobTitleEn }),
            },
            { key: 'stage', header: t('stageLabel'), cell: (r) => t(`stage.${r.stage}`) },
            { key: 'band', header: t('col.band'), cell: (r) => tb(r.aiBand) },
            { key: 'outcome', header: t('outcomeLabel'), cell: (r) => t(`outcome.${r.outcome}`) },
            {
              key: 'reason',
              header: t('col.reason'),
              cell: (r) => <div className="min-w-48 [overflow-wrap:anywhere]">{r.reason}</div>,
            },
            {
              key: 'date',
              header: t('col.date'),
              cell: (r) => format.dateTime(r.decidedAt, { dateStyle: 'medium' }),
            },
          ]}
        />
      )}
      {nextCursor ? (
        <div className="mt-4">
          <ButtonLink variant="secondary" href={`/${locale}/staff/dashboard/overrides?${moreQs}`}>
            {t('more')}
          </ButtonLink>
        </div>
      ) : null}
    </>
  );
}
