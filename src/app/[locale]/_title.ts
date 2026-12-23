import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getContainer } from '@/container';

type Params<T> = { params: Promise<T> };

/**
 * `generateMetadata` for a page, from the message key of its heading. Next renders metadata apart from the
 * page's access check, so a title never holds a candidate code or other case data.
 */
export const pageTitle =
  (key: string) =>
  async ({ params }: Params<{ locale: string }>): Promise<Metadata> => {
    const t = await getTranslations({ locale: (await params).locale });
    return { title: t(key) };
  };

/** The same for a page about one published job: its title, inside the message `key` if given. Only public data. */
export const jobPageTitle =
  (key?: string) =>
  async ({ params }: Params<{ locale: string; slug: string }>): Promise<Metadata> => {
    const { locale, slug } = await params;
    const c = getContainer();
    const [t, job] = await Promise.all([
      getTranslations({ locale }),
      c.jobs.getPublishedJobBySlug(slug, c.clock.now()),
    ]);
    if (!job) return { title: t('careers.notFoundTitle') };
    const title = locale === 'bn' ? job.titleBn : job.titleEn;
    return { title: key ? t(key, { title }) : title };
  };
