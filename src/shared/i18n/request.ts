import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/shared/kernel';

export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  return {
    locale,
    timeZone: 'Asia/Dhaka',
    messages: (await import(`../../../messages/${locale}.json`)).default,
  };
});
