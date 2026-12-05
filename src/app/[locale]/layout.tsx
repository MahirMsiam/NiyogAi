import type { Metadata } from 'next';
import { Noto_Sans_Bengali } from 'next/font/google';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { isLocale } from '@/shared/i18n/request';
import '../globals.css';

// Self-hosted at build time by next/font: no runtime request to a font CDN (02 §2.2).
const noto = Noto_Sans_Bengali({
  subsets: ['bengali', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-bengali',
  display: 'swap',
});

export async function generateMetadata({ params }: LayoutProps<'/[locale]'>): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: isLocale(locale) ? locale : 'bn', namespace: 'common' });
  return { title: { default: t('appName'), template: `%s · ${t('appName')}` } };
}

export default async function LocaleLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  // Render per request: job lists must be current, and the CSP nonce only exists for a real request.
  await connection();
  const t = await getTranslations('common');
  return (
    <html lang={locale} className={noto.variable}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-surface focus:p-2"
        >
          {t('skipToContent')}
        </a>
        <p role="note" className="bg-warning-soft px-4 py-2 text-center text-body-sm text-foreground">
          {t('demoBanner')}
        </p>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
