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

/** A published job's own title, or the not-found heading. Only public data. */
export async function jobTitle({ params }: Params<{ locale: string; slug: string }>): Promise<string> {
  const { locale, slug } = await params;
  const c = getContainer();
  const job = await c.jobs.getPublishedJobBySlug(slug, c.clock.now());
  if (job) return locale === 'bn' ? job.titleBn : job.titleEn;
  return (await getTranslations({ locale, namespace: 'careers' }))('notFoundTitle');
}
