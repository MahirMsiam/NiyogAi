import { redirect } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { STAGE_MINUTES } from '@/modules/evaluation';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { currentUser } from '../../../../_session';
import { StartStage } from './StartStage';

export default async function AssessmentOverviewPage({
  params,
}: PageProps<'/[locale]/me/assessment/[applicationId]'>) {
  const { locale: raw, applicationId } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const here = `/${locale}/me/assessment/${applicationId}`;
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(here)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/queue`);
  const [t, format, overview] = await Promise.all([
    getTranslations('assessment'),
    getFormatter(),
    getContainer().assessment.overview({ id: user.id }, applicationId),
  ]);
  if (!overview.ok)
    return (
      <>
        <EmptyState message={t('noWindow')} />
        <div className="mt-4">
          <ButtonLink href={`/${locale}/me/applications`}>{t('back')}</ButtonLink>
        </div>
      </>
    );
  const { closesAt, stages } = overview.value;
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mt-2">{t('intro')}</p>
      <p className="mt-1 text-body-sm text-muted-foreground">
        {t('closesOn', { date: format.dateTime(closesAt, { dateStyle: 'medium', timeStyle: 'short' }) })}
      </p>
      <ol className="mt-6 grid gap-4">
        {stages.map(({ stage, state }) => (
          <Card as="li" key={stage}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-h3 font-semibold">{t(`stageTitle.${stage}`)}</h2>
              <span className="text-body-sm text-muted-foreground">
                {t('stageInfo', { minutes: STAGE_MINUTES[stage] })} · {t(`state.${state}`)}
              </span>
            </div>
            {stage === 3 ? (
              state === 'locked' ? null : (
                <p className="mt-3">{t('voiceSoon')}</p>
              )
            ) : state === 'ready' || state === 'in_progress' ? (
              <div className="mt-3">
                <StartStage
                  applicationId={applicationId}
                  stage={stage}
                  resume={state === 'in_progress'}
                  href={`${here}/stage/${stage}`}
                />
              </div>
            ) : null}
          </Card>
        ))}
      </ol>
    </>
  );
}
