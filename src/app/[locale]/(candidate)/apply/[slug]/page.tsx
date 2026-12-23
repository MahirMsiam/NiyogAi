import { notFound, redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import { DISTRICTS, MAX_CV_BYTES } from '@/modules/pipeline';
import { EDUCATION_LEVELS } from '@/modules/jobs';
import type { Locale } from '@/shared/kernel';
import { currentUser } from '../../../_session';
import { ApplyForm } from './ApplyForm';
import { jobTitle } from '../../../_title';

export async function generateMetadata(props: PageProps<'/[locale]/apply/[slug]'>) {
  const t = await getTranslations({ locale: (await props.params).locale, namespace: 'apply' });
  return { title: t('title', { title: await jobTitle(props) }) };
}

export default async function ApplyPage({ params }: PageProps<'/[locale]/apply/[slug]'>) {
  const { locale: l, slug } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/apply/${slug}`)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/queue`);
  const c = getContainer();
  const job = await c.jobs.getPublishedJobBySlug(slug, c.clock.now());
  if (!job) notFound();
  const t = await getTranslations('apply');
  const title = locale === 'bn' ? job.titleBn : job.titleEn;
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title', { title })}</h1>
      <p className="mb-6 mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <ApplyForm
        slug={job.slug}
        locale={locale}
        districts={[...DISTRICTS]}
        educationLevels={[...EDUCATION_LEVELS]}
        maxCvBytes={MAX_CV_BYTES}
        nextHref={`/${locale}/me/applications`}
      />
    </>
  );
}
