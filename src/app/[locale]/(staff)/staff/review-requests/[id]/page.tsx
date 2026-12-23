import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { staffUser } from '../../_guard';
import { RequestDecision } from './RequestDecision';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('staff.requests.title');

export default async function ReviewRequestPage({
  params,
}: PageProps<'/[locale]/staff/review-requests/[id]'>) {
  const { locale: l, id } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, result] = await Promise.all([
    getTranslations('staff.requests'),
    getContainer().reviewRequests.get(user, id),
  ]);
  if (!result.ok) {
    if (result.error.code === 'not_found') notFound();
    return <p role="alert">{t('forbidden')}</p>;
  }
  const r = result.value;
  return (
    <>
      <Link href={`/${locale}/staff/review-requests`} className="text-body-sm text-primary underline">
        ← {t('back')}
      </Link>
      <section className="mt-3 max-w-prose rounded-md border border-border bg-surface p-5">
        <h1 className="text-h2 font-semibold">{t('detailTitle', { code: r.candidateCode })}</h1>
        <p className="mt-1 text-muted-foreground">
          {locale === 'bn' ? r.jobTitleBn : r.jobTitleEn} · {t(`stage.${r.stage}`)}
        </p>
        <h2 className="mt-4 font-medium">{t('message')}</h2>
        <p className="mt-1 whitespace-pre-wrap">{r.message}</p>
      </section>
      <div className="mt-4">
        <RequestDecision requestId={r.id} code={r.candidateCode} />
      </div>
    </>
  );
}
