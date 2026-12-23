import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isUuid } from '@/modules/pipeline';
import { DIMENSIONS, type Comparison, type Dimension, type FairnessStage } from '@/modules/trust';
import type { Locale } from '@/shared/kernel';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { FairnessChart } from '@/ui/FairnessChart';
import { Select } from '@/ui/Select';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../_guard';
import { pauseWhy } from '../_pause-why';
import { StaffTabs } from '../_tabs';
import { pageTitle } from '../../../_title';

const linkClass = 'inline-flex min-h-11 items-center text-primary underline';
const FAIRNESS_STAGES: FairnessStage[] = ['screening', 'assessment', 'viva'];
const REVIEW_STATES = ['open', 'upheld', 'overturned'] as const;

export const generateMetadata = pageTitle('staff.dashboard.title');

export default async function DashboardPage({
  params,
  searchParams,
}: PageProps<'/[locale]/staff/dashboard'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const sp = await searchParams;
  const requested = typeof sp.jobId === 'string' && isUuid(sp.jobId) ? sp.jobId : undefined;
  const c = getContainer();
  const [t, tp, tg, format, jobsResult, linked] = await Promise.all([
    getTranslations('staff.dashboard'),
    getTranslations('staff.pauses'),
    getTranslations('staff.groups'),
    getFormatter(),
    c.analytics.jobsWithApplications(user),
    c.jobs.getJobTitles(requested ? [requested] : []),
  ]);
  const forbidden = <p role="alert">{t('forbidden')}</p>;
  if (!jobsResult.ok) return forbidden;
  const isAdmin = user.role === 'hr_admin';
  const title = (x: { titleBn: string; titleEn: string }) => (locale === 'bn' ? x.titleBn : x.titleEn);
  const header = (jobId?: string) => (
    <>
      <StaffTabs locale={locale} current="dashboard" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-4 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {isAdmin ? (
        <p className="mb-4 flex flex-wrap gap-x-6">
          <Link
            href={`/${locale}/staff/dashboard/overrides${jobId ? `?jobId=${jobId}` : ''}`}
            className={linkClass}
          >
            {t('overridesLink')}
          </Link>
          <Link href={`/${locale}/staff/dashboard/groups`} className={linkClass}>
            {t('groupsLink')}
          </Link>
        </p>
      ) : null}
    </>
  );

  const jobs = jobsResult.value;
  if (jobs.length === 0)
    return (
      <>
        {header()}
        <EmptyState message={t('empty')} />
      </>
    );
  // A link to a real job without applications stays on that job; anything else falls back to the first one.
  const linkedTitle = requested ? linked.get(requested) : undefined;
  const jobId = linkedTitle ? requested! : jobs[0]!.id;
  const options = jobs.some((j) => j.id === jobId) ? jobs : [{ id: jobId, ...linkedTitle! }, ...jobs];

  const [analytics, oversight, pauses, fairness] = await Promise.all([
    c.analytics.forJob(user, jobId),
    c.oversight.stats(user, jobId),
    c.pauses.list(user, { jobPostingId: jobId }),
    isAdmin ? c.fairness.forJob(user, jobId) : null,
  ]);
  if (!analytics.ok || !oversight.ok || !pauses.ok || (fairness && !fairness.ok)) return forbidden;
  const { funnel, toShortlist, toOffer } = analytics.value;
  const { agreement, overrides, reviews } = oversight.value;
  const active = pauses.value.filter((p) => !p.liftedAt);

  const num = (n: number) => format.number(n);
  const percent = (n: number) => format.number(n, { style: 'percent', maximumFractionDigits: 0 });
  const share = (part: number, whole: number) => (whole === 0 ? t('none') : percent(part / whole));
  const date = (d: Date) => format.dateTime(d, { dateStyle: 'medium' });
  const groupLabel = (dimension: Dimension) => (group: string) => {
    if (group === 'unmapped') return t('group.unmapped');
    if (dimension === 'division') return tg(`division.${group as (typeof DIMENSIONS.division)[number]}`);
    if (dimension === 'university_type')
      return tg(`type.${group as (typeof DIMENSIONS.university_type)[number]}`);
    return t(`group.${group as (typeof DIMENSIONS.gender)[number]}`);
  };

  const fairnessStage = (stage: FairnessStage, comparison: Comparison) => {
    // Newest first, so the first fairness pause of the stage is the latest one.
    const lifted = pauses.value.find((p) => p.stage === stage && p.reason === 'adverse_impact')?.liftedAt;
    return (
      <div key={stage} className="mt-6">
        <h3 className="text-h3 font-semibold">{t(`stage.${stage}`)}</h3>
        {lifted ? (
          <p className="mt-1 max-w-prose font-medium">{t('liftedNote', { date: date(lifted) })}</p>
        ) : null}
        {(Object.keys(DIMENSIONS) as Dimension[]).map((dimension) => (
          <div key={dimension} className="mt-4 flex flex-col gap-3">
            <h4 className="font-semibold">{t(`dimension.${dimension}`)}</h4>
            <FairnessChart
              lines={comparison.lines[dimension]}
              limit={comparison.limit}
              labels={{
                group: groupLabel(dimension),
                rate: (pct) => t('rate', { rate: percent(pct / 100) }),
                state: (s) => t(`state.${s}`),
              }}
            />
            <DataTable
              caption={t('fairnessCaption', {
                stage: t(`stage.${stage}`),
                dimension: t(`dimension.${dimension}`),
              })}
              rows={comparison.lines[dimension]}
              rowKey={(l) => l.group}
              columns={[
                { key: 'group', header: t('col.group'), cell: (l) => groupLabel(dimension)(l.group) },
                {
                  key: 'size',
                  header: t('col.size'),
                  cell: (l) => (l.size ? t(`size.${l.size}`) : t('none')),
                },
                {
                  key: 'rate',
                  header: t('col.rate'),
                  cell: (l) => (l.ratePct === null ? t('none') : percent(l.ratePct / 100)),
                },
                {
                  key: 'ratio',
                  header: t('col.ratio'),
                  cell: (l) =>
                    l.ratio === null ? t('none') : format.number(l.ratio, { minimumFractionDigits: 2 }),
                },
                {
                  key: 'state',
                  header: t('col.result'),
                  cell: (l) =>
                    l.state === 'warning' ? (
                      <StatusBadge tone="action" label={t('state.warning')} />
                    ) : (
                      t(`state.${l.state}`)
                    ),
                },
              ]}
            />
          </div>
        ))}
      </div>
    );
  };

  return (
    <>
      {header(jobId)}
      <form method="get" className="mb-8 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          id="jobId"
          label={t('job')}
          defaultValue={jobId}
          options={options.map((j) => ({ value: j.id, label: title(j) }))}
        />
        <Button type="submit" variant="secondary">
          {t('show')}
        </Button>
      </form>

      <section className="mb-8">
        <h2 className="mb-3 text-h2 font-bold">{t('pausesTitle')}</h2>
        {active.length === 0 ? (
          <p className="text-muted-foreground">{t('noPauses')}</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {active.map((p) => (
                <li key={p.id}>
                  <span className="font-medium">{t(`stage.${p.stage}`)}</span> · {pauseWhy(tp, p)} ·{' '}
                  {t('since', { date: date(p.startedAt) })}
                </li>
              ))}
            </ul>
            <Link href={`/${locale}/staff/jobs/${jobId}/pauses`} className={linkClass}>
              {t('pauseLink')}
            </Link>
          </>
        )}
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-h2 font-bold">{t('funnelTitle')}</h2>
        <DataTable
          caption={t('funnelTitle')}
          rows={funnel}
          rowKey={(r) => r.stage}
          columns={[
            { key: 'stage', header: t('col.stage'), cell: (r) => t(`stage.${r.stage}`) },
            { key: 'reached', header: t('col.reached'), cell: (r) => num(r.reached) },
            { key: 'passed', header: t('col.passed'), cell: (r) => num(r.passed) },
            { key: 'notPassed', header: t('col.notPassed'), cell: (r) => num(r.notPassed) },
            { key: 'left', header: t('col.left'), cell: (r) => num(r.left) },
            { key: 'inProgress', header: t('col.inProgress'), cell: (r) => num(r.inProgress) },
            { key: 'dropOff', header: t('col.dropOff'), cell: (r) => share(r.notPassed + r.left, r.reached) },
          ]}
        />
        <p className="mt-2 max-w-prose text-body-sm text-muted-foreground">{t('funnelNote')}</p>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-h2 font-bold">{t('timesTitle')}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(
            [
              ['toShortlist', toShortlist],
              ['toOffer', toOffer],
            ] as const
          ).map(([key, d]) => (
            <Card key={key}>
              <h3 className="font-semibold">{t(key)}</h3>
              <p className="mt-1 text-h2 font-bold">
                {d.medianDays === null
                  ? t('noneYet')
                  : t('days', {
                      days: format.number(d.medianDays, {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      }),
                    })}
              </p>
              <p className="text-body-sm text-muted-foreground">{t('candidates', { count: d.n })}</p>
            </Card>
          ))}
        </div>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-h2 font-bold">{t('oversightTitle')}</h2>
        <DataTable
          caption={t('agreementCaption')}
          rows={agreement}
          rowKey={(r) => r.stage}
          columns={[
            { key: 'stage', header: t('col.stage'), cell: (r) => t(`stage.${r.stage}`) },
            { key: 'drawn', header: t('col.drawn'), cell: (r) => num(r.drawn) },
            { key: 'reviewed', header: t('col.reviewed'), cell: (r) => num(r.reviewed) },
            { key: 'agreed', header: t('col.agreed'), cell: (r) => num(r.agreed) },
            { key: 'agreement', header: t('col.agreement'), cell: (r) => share(r.agreed, r.reviewed) },
          ]}
        />
        <p className="mt-3">{t('overrides', { count: overrides })}</p>
        <h3 className="mt-3 font-semibold">{t('reviewsTitle')}</h3>
        <dl className="flex flex-wrap gap-x-6 gap-y-1">
          {REVIEW_STATES.map((s) => (
            <div key={s} className="flex gap-2">
              <dt className="text-muted-foreground">{t(`review.${s}`)}</dt>
              <dd className="font-medium">{num(reviews[s])}</dd>
            </div>
          ))}
        </dl>
      </section>

      {fairness ? (
        <section>
          <h2 className="mb-3 text-h2 font-bold">{t('fairnessTitle')}</h2>
          <ul className="max-w-prose list-disc ps-5 text-body-sm">
            <li>{t('noteBars', { limit: format.number(fairness.value.screening.limit) })}</li>
            <li>{t('noteWarning', { limit: format.number(fairness.value.screening.limit) })}</li>
            <li>{t('noteTens')}</li>
            <li>{t('notePause')}</li>
          </ul>
          {FAIRNESS_STAGES.map((stage) => fairnessStage(stage, fairness.value[stage]))}
        </section>
      ) : null}
    </>
  );
}
