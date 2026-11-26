import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations('careers');
  return (
    <main id="main" className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
      <h1 className="text-h1 font-bold">{t('notFoundTitle')}</h1>
      <p className="mt-2 text-muted-foreground">{t('notFoundBody')}</p>
    </main>
  );
}
