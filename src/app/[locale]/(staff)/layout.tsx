import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { LanguageToggle } from '@/ui/LanguageToggle';
import type { Locale } from '@/shared/kernel';
import { SignOutButton } from '../_components/SignOutButton';
import { currentUser } from '../_session';

export default async function StaffLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, ta, user] = await Promise.all([
    getTranslations('common'),
    getTranslations('auth'),
    currentUser(),
  ]);
  const tn = await getTranslations('staff');
  // Everyone on the review team sees when a job's automatic declines are paused.
  const c = getContainer();
  const paused = user?.mfaVerified ? await c.pauses.list(user, { activeOnly: true }) : null;
  const pausedJobs = paused?.ok ? [...new Set(paused.value.map((p) => p.jobPostingId))] : [];
  const titles = await c.jobs.getJobTitles(pausedJobs);
  return (
    <>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href={`/${locale}/staff/queue`} className="text-h3 font-bold text-primary">
            {t('appName')} · {tn('nav')}
          </Link>
          <Link href={`/${locale}/staff/review-requests`} className="text-primary underline">
            {tn('requestsLink')}
          </Link>
          <div className="flex items-center gap-2">
            {user?.mfaVerified ? (
              <Link href={`/${locale}/staff/audit`} className="text-body-sm text-primary underline">
                {tn('auditLink')}
              </Link>
            ) : null}
            <LanguageToggle current={locale} label={t('switchLanguage')} />
            {user ? <SignOutButton label={ta('signOut')} to={`/${locale}/staff/sign-in`} /> : null}
          </div>
        </div>
      </header>
      {pausedJobs.length > 0 ? (
        <div role="status" className="border-b border-warning bg-warning-soft px-4 py-3 sm:px-6">
          <p className="mx-auto max-w-[1200px] font-medium">
            {tn('pauseBanner.title', { count: pausedJobs.length })}{' '}
            {pausedJobs.map((id) => (
              <Link key={id} href={`/${locale}/staff/jobs/${id}/pauses`} className="me-3 underline">
                {tn('pauseBanner.open', {
                  job: locale === 'bn' ? (titles.get(id)?.titleBn ?? id) : (titles.get(id)?.titleEn ?? id),
                })}
              </Link>
            ))}
          </p>
        </div>
      ) : null}
      <main id="main" className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
        {children}
      </main>
    </>
  );
}
