import { redirect } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import { QUESTION_COUNT } from '@/modules/onboarding';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge, type StatusTone } from '@/ui/StatusBadge';
import { currentUser } from '../../../../../_session';
import { CheckInForm } from './CheckInForm';
import { pageTitle } from '../../../../../_title';

const TONE: Record<string, StatusTone> = { open: 'action', answered: 'advance', missed: 'decline' };

export const generateMetadata = pageTitle('checkins.title');

export default async function CheckInPage({ params }: PageProps<'/[locale]/me/onboarding/check-in/[id]'>) {
  const { locale: raw, id } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  const here = `/${locale}/me/onboarding/check-in/${id}`;
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(here)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/check-ins`);
  const [t, format, got] = await Promise.all([
    getTranslations('checkins'),
    getFormatter(),
    getContainer().onboarding.checkIns.getMine(user, id),
  ]);
  const back = (
    <div className="mt-6">
      <ButtonLink variant="secondary" href={`/${locale}/me/onboarding`}>
        {t('back')}
      </ButtonLink>
    </div>
  );
  if (!got.ok)
    return (
      <>
        <EmptyState message={got.error.code === 'forbidden' ? t('forbidden') : t('notFound')} />
        {back}
      </>
    );
  const { checkIn, noticeRequired } = got.value;
  const questions = Array.from({ length: QUESTION_COUNT }, (_, i) => t(`q${i + 1}`));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-bold">{t('day', { day: checkIn.day })}</h1>
        <StatusBadge tone={TONE[checkIn.status]!} label={t(`status.${checkIn.status}`)} />
      </div>
      <div className="mt-6">
        <Card as="section">
          <h2 className="text-h3 font-semibold">{t('noticeTitle')}</h2>
          <p className="mt-2 max-w-prose">{t('notice')}</p>
        </Card>
      </div>
      {checkIn.status === 'open' ? (
        <div className="mt-6">
          <CheckInForm id={checkIn.id} questions={questions} noticeRequired={noticeRequired} />
        </div>
      ) : null}
      {checkIn.status === 'answered' && checkIn.answers ? (
        <section className="mt-6" aria-labelledby="answers-title">
          <h2 id="answers-title" className="text-h2 font-semibold">
            {t('yourAnswers')}
          </h2>
          <p className="mt-2 text-muted-foreground">
            {t('answeredNote')}
            {checkIn.answeredAt
              ? ` ${format.dateTime(checkIn.answeredAt, { dateStyle: 'medium', timeZone: 'Asia/Dhaka' })}`
              : ''}
          </p>
          <ol className="mt-4 grid gap-3">
            {questions.map((q, i) => (
              <li key={q}>
                {q} <strong>{format.number(checkIn.answers![i]!)}</strong>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {checkIn.status === 'missed' ? <p className="mt-6 max-w-prose">{t('missedNote')}</p> : null}
      {back}
    </>
  );
}
