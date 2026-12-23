import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import { PRACTICE_FAMILIES } from '@/modules/assistant';
import type { Locale } from '@/shared/kernel';
import { currentUser } from '../../_session';
import { PracticeRunner } from './PracticeRunner';
import { pageTitle } from '../../_title';

export const generateMetadata = pageTitle('practice.title');

export default async function PracticePage({ params, searchParams }: PageProps<'/[locale]/practice'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/practice`)}`);
  // Practice is not offered to staff, and no staff screen reads it.
  if (isStaff(user.role)) redirect(`/${locale}/staff/queue`);
  // The runner keeps the session id in the URL, so a reload returns to the next question.
  const id = z
    .string()
    .uuid()
    .safeParse((await searchParams).session);
  const found = id.success ? await getContainer().assistant.practice.get(user, id.data) : null;
  const t = await getTranslations('practice');
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <p role="note" className="mt-2 max-w-prose font-medium">
        {t('notice')}
      </p>
      <p className="mt-2 max-w-prose text-body-sm text-muted-foreground">{t('kept')}</p>
      <PracticeRunner
        locale={locale}
        resume={found?.ok && found.value.status === 'active' ? found.value : null}
        families={PRACTICE_FAMILIES.map((f) => ({ id: f, label: t(`family.${f}`) }))}
      />
    </>
  );
}
