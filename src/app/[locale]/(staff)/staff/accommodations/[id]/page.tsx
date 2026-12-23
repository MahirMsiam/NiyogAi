import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { staffUser } from '../../_guard';
import { AccommodationActions } from './AccommodationActions';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('staff.accommodations.title');

export default async function AccommodationPage({
  params,
}: PageProps<'/[locale]/staff/accommodations/[id]'>) {
  const { locale: l, id } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, tr, result] = await Promise.all([
    getTranslations('staff.accommodations'),
    getTranslations('staff.review'),
    getContainer().accommodations.get(user, id),
  ]);
  if (!result.ok) {
    if (result.error.code === 'not_found') notFound();
    return <p role="alert">{tr('errorForbidden')}</p>;
  }
  const r = result.value;
  return (
    <>
      <Link href={`/${locale}/staff/accommodations`} className="text-body-sm text-primary underline">
        ← {tr('back')}
      </Link>
      <section className="mt-3 max-w-prose rounded-md border border-border bg-surface p-5">
        <h1 className="text-h1 font-bold">{t('detailTitle', { code: r.candidateCode })}</h1>
        <p className="mt-2 text-caption font-medium text-primary">{tr('blindNote')}</p>
        <h2 className="mt-6 text-h3 font-semibold">{t('note')}</h2>
        <p className="mt-2 whitespace-pre-wrap">{r.note}</p>
        {r.status === 'pending' ? (
          <div className="mt-6">
            <AccommodationActions id={r.id} code={r.candidateCode} />
          </div>
        ) : (
          <p className="mt-6">{t(`status.${r.status}`)}</p>
        )}
      </section>
    </>
  );
}
