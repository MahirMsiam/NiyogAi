import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getContainer } from '@/container';
import type { Locale } from '@/shared/kernel';
import { ReviewPanel } from '@/ui/ReviewPanel';
import { staffUser } from '../../_guard';
import { AuditActions } from './AuditActions';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('staff.audit.title');

export default async function AuditSamplePage({ params }: PageProps<'/[locale]/staff/audit/[sampleId]'>) {
  const { locale: l, sampleId } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, format, result] = await Promise.all([
    getTranslations('staff.audit'),
    getFormatter(),
    getContainer().auditSampling.getSample(user, sampleId),
  ]);
  if (!result.ok) {
    if (result.error.code === 'not_found') notFound();
    return <p role="alert">{t('errorForbidden')}</p>;
  }
  const r = result.value;
  return (
    <>
      <Link href={`/${locale}/staff/audit`} className="text-body-sm text-primary underline">
        ← {t('back')}
      </Link>
      <div className="mt-3 grid gap-6 lg:grid-cols-[3fr_2fr]">
        <ReviewPanel
          title={t('title1', { code: r.candidateCode })}
          blindNote={t('blindNote')}
          cvHeading={t('cv')}
          cv={r.redactedCv ?? t('noEvidence')}
        />
        <div className="flex flex-col gap-4">
          <section className="rounded-md border border-border bg-surface p-5">
            <p className="font-medium">{t('decision', { outcome: t(`outcome.${r.outcome}`) })}</p>
            {r.aiBand ? (
              <p className="mt-2">
                {t('aiBand')}: {r.aiBand}
              </p>
            ) : null}
            {r.fitScore === null ? null : (
              <p className="mt-2">{t('score', { score: format.number(r.fitScore) })}</p>
            )}
          </section>
          <AuditActions sampleId={r.sampleId} canReinstate={r.canReinstate} />
        </div>
      </div>
    </>
  );
}
