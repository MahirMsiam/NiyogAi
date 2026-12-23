import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { Card } from '@/ui/Card';
import { ChatPanel } from '@/ui/ChatPanel';
import { EmptyState } from '@/ui/EmptyState';
import { pageTitle } from '../../_title';

export const generateMetadata = pageTitle('careers.title');

export default async function JobsPage({ params }: PageProps<'/[locale]/jobs'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const c = getContainer();
  const [t, format, jobs] = await Promise.all([
    getTranslations('careers'),
    getFormatter(),
    c.jobs.listPublishedJobs(c.clock.now()),
  ]);
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      {jobs.length === 0 ? (
        <div className="mt-8">
          <EmptyState message={t('empty')} />
        </div>
      ) : (
        <ul className="mt-8 grid gap-4 md:grid-cols-2">
          {jobs.map((j) => {
            const title = locale === 'bn' ? j.titleBn : j.titleEn;
            return (
              <Card as="li" key={j.slug}>
                <h2 className="text-h3 font-semibold">
                  <Link
                    href={`/${locale}/jobs/${j.slug}`}
                    className="text-primary underline-offset-4 hover:underline"
                    aria-label={t('viewJob', { title })}
                  >
                    {title}
                  </Link>
                </h2>
                <p className="mt-2 flex items-center gap-1.5 text-body-sm text-muted-foreground">
                  <MapPin className="size-4" aria-hidden />
                  <span>
                    {t('location')}: {j.location}
                  </span>
                </p>
                <p className="mt-1 text-body-sm">{t('vacancies', { count: j.vacancies })}</p>
                <p className="mt-1 text-body-sm font-medium text-warning">
                  {t('closes', { date: format.dateTime(j.closesAt, { dateStyle: 'medium' }) })}
                </p>
              </Card>
            );
          })}
        </ul>
      )}
      <div className="mt-10">
        <ChatPanel hrEmail={c.assistant.hrContact} />
      </div>
    </>
  );
}
