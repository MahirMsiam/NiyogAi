import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { LanguageToggle } from '@/ui/LanguageToggle';
import type { Locale } from '@/shared/kernel';

export default async function PublicLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const locale = (await params).locale as Locale;
  // Segments render in parallel, so each one sets the locale itself before translating.
  setRequestLocale(locale);
  const t = await getTranslations('common');
  return (
    <>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href={`/${locale}/jobs`} className="text-h3 font-bold text-primary">
            {t('appName')}
          </Link>
          <LanguageToggle current={locale} path="/jobs" label={t('switchLanguage')} />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
        {children}
      </main>
    </>
  );
}
