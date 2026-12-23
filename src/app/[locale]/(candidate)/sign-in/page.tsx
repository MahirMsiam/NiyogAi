import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { Locale } from '@/shared/kernel';
import { OtpForm } from '../../_components/OtpForm';
import { currentUser, safeNext } from '../../_session';
import { pageTitle } from '../../_title';

export const generateMetadata = pageTitle('auth.signInTitle');

export default async function SignInPage({ params, searchParams }: PageProps<'/[locale]/sign-in'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const next = safeNext((await searchParams).next, locale, `/${locale}/me/applications`);
  if (await currentUser()) redirect(next);
  const t = await getTranslations('auth');
  return (
    <>
      <h1 className="text-h1 font-bold">{t('signInTitle')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('signInIntro')}</p>
      <OtpForm next={next} />
    </>
  );
}
