import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { currentUser } from '../../../_session';
import { TotpForm } from './TotpForm';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.twofa.title');

export default async function TwoFactorPage({ params }: PageProps<'/[locale]/staff/2fa'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/staff/sign-in`);
  const t = await getTranslations('staff.twofa');
  if (!isStaff(user.role)) return <p role="alert">{t('notStaff')}</p>;
  if (user.mfaVerified) redirect(`/${locale}/staff/queue`);
  return (
    <>
      <h1 className="mb-6 text-h1 font-bold">{t('title')}</h1>
      <TotpForm enrolled={user.mfaEnrolled} next={`/${locale}/staff/queue`} />
    </>
  );
}
