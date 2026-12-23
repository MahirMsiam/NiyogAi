import { redirect } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import { MAX_CV_BYTES } from '@/modules/pipeline';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ChatPanel } from '@/ui/ChatPanel';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge } from '@/ui/StatusBadge';
import { Stepper, type StepState } from '@/ui/Stepper';
import { currentUser } from '../../../_session';
import { RequestReview } from './RequestReview';
import { ReuploadCv } from './ReuploadCv';
import { ASSESSMENT_OPEN, STATUS_VIEW, STOPPED, VIVA_OPEN } from './status-view';
import { pageTitle } from '../../../_title';

const STEPS = ['applied', 'screening', 'assessment', 'viva', 'offer', 'onboarding'] as const;

export const generateMetadata = pageTitle('me.title');

export default async function MyApplicationsPage({ params }: PageProps<'/[locale]/me/applications'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/me/applications`)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/queue`);
  const { pipeline, onboarding } = getContainer();
  const [t, ts, tp, format, apps, offers] = await Promise.all([
    getTranslations('me'),
    getTranslations('status'),
    getTranslations('practice'),
    getFormatter(),
    pipeline.getApplicationsForUser(user.id),
    onboarding.offers.myOffers(user),
  ]);
  const offerByApplication = new Map(
    (offers.ok ? offers.value : [])
      .filter((o) => o.status === 'approved')
      .map((o) => [o.applicationId, o.offerId]),
  );
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <div className="mt-2">
        <ButtonLink variant="secondary" href={`/${locale}/practice`}>
          {tp('link')}
        </ButtonLink>
      </div>
      {apps.length === 0 ? (
        <div className="mt-8">
          <EmptyState message={t('empty')} />
          <div className="mt-4">
            <ButtonLink href={`/${locale}/jobs`}>{t('browse')}</ButtonLink>
          </div>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4">
          {apps.map((a) => {
            const v = STATUS_VIEW[a.status];
            const stopped = STOPPED.includes(a.status);
            const title = locale === 'bn' ? a.jobTitleBn : a.jobTitleEn;
            const steps = STEPS.map((s, i) => ({
              label: t(`steps.${s}`),
              state: (i < v.step
                ? 'done'
                : i === v.step
                  ? stopped
                    ? 'blocked'
                    : 'current'
                  : 'upcoming') as StepState,
            }));
            return (
              <Card as="li" key={a.id}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-h3 font-semibold">{title}</h2>
                  <StatusBadge tone={v.tone} label={ts(v.label)} />
                </div>
                <p className="mt-1 text-body-sm text-muted-foreground">
                  {t('updated', { date: format.dateTime(a.statusChangedAt, { dateStyle: 'medium' }) })}
                </p>
                {a.nextStep !== 'none' ? <p className="mt-3">{t(`next.${a.nextStep}`)}</p> : null}
                {ASSESSMENT_OPEN.includes(a.status) ? (
                  <div className="mt-3">
                    <ButtonLink href={`/${locale}/me/assessment/${a.id}`}>{t('openAssessment')}</ButtonLink>
                  </div>
                ) : null}
                {VIVA_OPEN.includes(a.status) ? (
                  <div className="mt-3">
                    <ButtonLink href={`/${locale}/me/viva/${a.id}`}>{t('openViva')}</ButtonLink>
                  </div>
                ) : null}
                {offerByApplication.has(a.id) ? (
                  <div className="mt-3">
                    <ButtonLink href={`/${locale}/me/offers/${offerByApplication.get(a.id)}`}>
                      {t('openOffer')}
                    </ButtonLink>
                  </div>
                ) : null}
                <ReuploadCv
                  applicationId={a.id}
                  maxCvBytes={MAX_CV_BYTES}
                  active={a.status === 'needs_text_cv'}
                />
                {a.status === 'declined' ? <RequestReview applicationId={a.id} /> : null}
                <div className="mt-4">
                  <Stepper
                    label={t('progress', { title })}
                    steps={steps}
                    stateLabels={{
                      done: t('stepState.done'),
                      current: t('stepState.current'),
                      upcoming: t('stepState.upcoming'),
                      blocked: t('stepState.blocked'),
                    }}
                  />
                </div>
              </Card>
            );
          })}
        </ul>
      )}
      <div className="mt-10">
        <ChatPanel hrEmail={getContainer().assistant.hrContact} />
      </div>
    </>
  );
}
