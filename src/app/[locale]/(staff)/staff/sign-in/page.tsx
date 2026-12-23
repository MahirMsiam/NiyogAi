import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { OtpForm } from '../../../_components/OtpForm';
import { currentUser } from '../../../_session';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('auth.staffSignInTitle');

export default async function StaffSignInPage({ params }: PageProps<'/[locale]/staff/sign-in'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (user && isStaff(user.role)) redirect(`/${locale}/staff/2fa`);
  const t = await getTranslations('auth');
  return (
    <>
      <h1 className="text-h1 font-bold">{t('staffSignInTitle')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('staffSignInIntro')}</p>
      <OtpForm next={`/${locale}/staff/2fa`} />
    </>
  );
}
