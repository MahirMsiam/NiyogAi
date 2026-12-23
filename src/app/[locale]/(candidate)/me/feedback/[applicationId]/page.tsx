import { notFound, redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { currentUser } from '../../../../_session';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('feedback.title');

export default async function FeedbackPage({ params }: PageProps<'/[locale]/me/feedback/[applicationId]'>) {
  const { locale: raw, applicationId } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const path = `/${locale}/me/feedback/${applicationId}`;
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(path)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/queue`);
  const c = getContainer();
  const found = await c.feedback.getForUser(user.id, applicationId);
  if (!found.ok) notFound();
  const app = await c.pipeline.getApplicationForUser(user.id, applicationId);
  const t = await getTranslations('feedback');
  const f = found.value;
  const title = app ? (locale === 'bn' ? app.jobTitleBn : app.jobTitleEn) : '';
  return (
    <>
      <h1 className="text-h1 font-bold">
        {f.kind === 'declined' ? t('title') : f.kind === 'lapsed' ? t('lapsedTitle') : t('vivaTitle')}
      </h1>
      {title ? <p className="mt-1 text-body-sm text-muted-foreground">{t('forJob', { title })}</p> : null}
      {f.kind === 'declined' ? (
        <>
          <div className="mt-6">
            <Card>
              <h2 className="text-h3 font-semibold">{t('summary')}</h2>
              <p className="mt-2">{f.report.summary}</p>
            </Card>
          </div>
          <div className="mt-4">
            <Card>
              <h2 className="text-h3 font-semibold">{t('strengths')}</h2>
              <ul className="mt-2 list-disc ps-5">
                {f.report.strengths.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </Card>
          </div>
          <div className="mt-4">
            <Card>
              <h2 className="text-h3 font-semibold">{t('improvements')}</h2>
              <ul className="mt-2 grid gap-3">
                {f.report.improvements.map((i) => (
                  <li key={i.area}>
                    <p className="font-semibold">{i.area}</p>
                    <p>{i.action}</p>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <div className="mt-4">
            <Card>
              <h2 className="text-h3 font-semibold">{t('practice')}</h2>
              <ul className="mt-2 list-disc ps-5">
                {f.report.practiceSuggestions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <p className="mt-3 text-body-sm text-muted-foreground">{t('practiceNote')}</p>
            </Card>
          </div>
        </>
      ) : f.report.kind === 'lapsed' ? (
        <div className="mt-6">
          <Card>
            <p>{f.report.notice}</p>
          </Card>
        </div>
      ) : (
        <div className="mt-6">
          <Card>
            <p>{f.report.opening}</p>
            <ul className="mt-4 grid gap-3">
              {f.report.criteria.map((c) => (
                <li key={c.criterion}>
                  <p className="font-semibold">
                    {t(`criteria.${c.criterion}`)}: {t(`band.${c.band}`)}
                  </p>
                  <p>{c.text}</p>
                </li>
              ))}
            </ul>
            <p className="mt-4">{f.report.closing}</p>
          </Card>
        </div>
      )}
      <div className="mt-6">
        <ButtonLink href={`/${locale}/me/applications`}>{t('back')}</ButtonLink>
      </div>
    </>
  );
}
