import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { staffUser } from '../_guard';
import { StaffTabs } from '../_tabs';
import { KnowledgeManager } from './KnowledgeManager';
import { pageTitle } from '../../../_title';

export const generateMetadata = pageTitle('staff.knowledge.title');

export default async function StaffKnowledgePage({ params }: PageProps<'/[locale]/staff/knowledge'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, list] = await Promise.all([
    getTranslations('staff.knowledge'),
    getContainer().assistant.knowledge.list(user),
  ]);
  return (
    <>
      <StaffTabs locale={locale} current="knowledge" />
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {list.ok ? <KnowledgeManager docs={list.value} /> : <p role="alert">{t('forbidden')}</p>}
    </>
  );
}
