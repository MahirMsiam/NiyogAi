import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../../../_guard';
import { pauseWhy, stagesPausedTwice } from '../../../_pause-why';
import { LiftForm } from './LiftForm';
import { pageTitle } from '../../../../../_title';

export const generateMetadata = pageTitle('staff.dashboard.pausesTitle');

export default async function PausesPage({ params }: PageProps<'/[locale]/staff/jobs/[id]/pauses'>) {
  const { locale: l, id } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const c = getContainer();
  const [t, format, result, titles] = await Promise.all([
    getTranslations('staff.pauses'),
    getFormatter(),
    c.pauses.list(user, { jobPostingId: id }),
    c.jobs.getJobTitles([id]),
  ]);
  if (!result.ok) return <p role="alert">{t('forbidden')}</p>;
  const title = titles.get(id);
  if (!title) notFound();
  const canLift = user.role === 'hr_admin';
  // Only where there is a lift form to read it above, and never for a recruiter.
  const activeStages = [...new Set(result.value.filter((p) => !p.liftedAt).map((p) => p.stage))];
  const fairness = canLift && activeStages.length > 0 ? await c.fairness.forJob(user, id) : null;
  const warned = fairness?.ok
    ? activeStages.filter((stage) =>
        Object.values(fairness.value[stage].lines).some((lines) => lines.some((x) => x.state === 'warning')),
      )
    : [];
  return (
    <>
      <Link href={`/${locale}/staff/queue`} className="text-body-sm text-primary underline">
        ← {t('back')}
      </Link>
      <h1 className="mt-3 text-h1 font-bold">
        {t('title', { job: locale === 'bn' ? title.titleBn : title.titleEn })}
      </h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {result.value.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <>
          {stagesPausedTwice(result.value).map((stage) => (
            <p key={stage} role="status" className="mb-4 max-w-prose font-medium">
              {t('bothActive', { stage: t(`stage.${stage}`) })}
            </p>
          ))}
          {warned.map((stage) => (
            <p key={stage} role="status" className="mb-4 max-w-prose font-medium">
              {t('fairnessWarning', { stage: t(`stage.${stage}`) })}{' '}
              <Link
                href={`/${locale}/staff/dashboard?jobId=${id}`}
                className="inline-flex min-h-11 items-center text-primary underline"
              >
                {t('checkDashboard')}
              </Link>
            </p>
          ))}
          <DataTable
            caption={t('caption')}
            rows={result.value}
            rowKey={(r) => r.id}
            columns={[
              { key: 'stage', header: t('col.stage'), cell: (r) => t(`stage.${r.stage}`) },
              { key: 'reason', header: t('col.reason'), cell: (r) => pauseWhy(t, r) },
              {
                key: 'started',
                header: t('col.started'),
                cell: (r) => format.dateTime(r.startedAt, { dateStyle: 'medium' }),
              },
              {
                key: 'status',
                header: t('col.status'),
                cell: (r) => (r.liftedAt ? t('lifted', { reason: r.liftReason ?? '' }) : t('active')),
              },
              {
                key: 'action',
                header: t('col.action'),
                cell: (r) =>
                  r.liftedAt ? null : canLift ? (
                    <LiftForm jobId={id} pauseId={r.id} />
                  ) : (
                    <span className="text-muted-foreground">{t('adminOnly')}</span>
                  ),
              },
            ]}
          />
        </>
      )}
    </>
  );
}
