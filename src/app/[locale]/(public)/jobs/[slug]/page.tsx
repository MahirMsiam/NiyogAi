import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { jobTitle } from '../../../_title';

const STEPS = ['l1', 'l2', 'viva', 'review', 'feedback'] as const;

export const generateMetadata = async (props: PageProps<'/[locale]/jobs/[slug]'>) => ({
  title: await jobTitle(props),
});

export default async function JobDetailPage({ params }: PageProps<'/[locale]/jobs/[slug]'>) {
  const { locale: l, slug } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const c = getContainer();
  const job = await c.jobs.getPublishedJobBySlug(slug, c.clock.now());
  if (!job) notFound();
  const [t, format] = await Promise.all([getTranslations('careers'), getFormatter()]);
  return (
    <article className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <div>
        <Link
          href={`/${locale}/jobs`}
          className="text-body-sm text-primary underline-offset-4 hover:underline"
        >
          ← {t('back')}
        </Link>
        <h1 className="mt-3 text-h1 font-bold">{locale === 'bn' ? job.titleBn : job.titleEn}</h1>
        <p className="mt-1 text-muted-foreground">
          {job.location} · {t('vacancies', { count: job.vacancies })}
        </p>
        <p className="mt-6 whitespace-pre-line">{locale === 'bn' ? job.descriptionBn : job.descriptionEn}</p>
      </div>
      <aside className="flex flex-col gap-4">
        <Card as="section">
          <h2 className="text-h3 font-semibold">{t('process.title')}</h2>
          <ol className="mt-3 list-decimal space-y-2 ps-5 text-body-sm">
            {STEPS.map((s) => (
              <li key={s}>{t(`process.${s}`)}</li>
            ))}
          </ol>
        </Card>
        <p className="font-medium text-warning">
          {t('closes', { date: format.dateTime(job.closesAt, { dateStyle: 'medium' }) })}
        </p>
        <ButtonLink href={`/${locale}/apply/${job.slug}`}>{t('apply')}</ButtonLink>
      </aside>
    </article>
  );
}
