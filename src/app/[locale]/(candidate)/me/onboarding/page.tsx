import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import { MAX_DOCUMENT_BYTES } from '@/modules/onboarding';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { ChatPanel } from '@/ui/ChatPanel';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge, type StatusTone } from '@/ui/StatusBadge';
import { currentUser } from '../../../_session';
import { UploadForm } from './UploadForm';
import { pageTitle } from '../../../_title';

const TONE: Record<string, StatusTone> = {
  missing: 'action',
  pending: 'progress',
  verified: 'advance',
  needs_review: 'borderline',
  accepted: 'advance',
};

const CHECKIN_TONE: Record<string, StatusTone> = { open: 'action', answered: 'advance', missed: 'decline' };

export const generateMetadata = pageTitle('documents.title');

export default async function OnboardingPage({ params }: PageProps<'/[locale]/me/onboarding'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/me/onboarding`)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/documents`);
  const [t, c, tp, mine, checkIns] = await Promise.all([
    getTranslations('documents'),
    getTranslations('checkins'),
    getTranslations('practice'),
    getContainer().onboarding.documents.listMine(user),
    getContainer().onboarding.checkIns.listMine(user),
  ]);
  if (!mine.ok)
    return (
      <>
        <EmptyState message={t('forbidden')} />
      </>
    );
  const find = (type: 'nid' | 'certificate', slot: number) =>
    mine.value.find((d) => d.type === type && d.slot === slot);
  // The first three slots are always there for the NID and the first certificate; more certificates appear as the last one is filled.
  const certSlots = [1, 2, 3].filter((s) => s === 1 || find('certificate', s) || find('certificate', s - 1));
  const slots = [
    { type: 'nid' as const, slot: 1 },
    ...certSlots.map((slot) => ({ type: 'certificate' as const, slot })),
  ];
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <p className="mt-2 max-w-prose text-body-sm text-muted-foreground">{t('privacy')}</p>
      <div className="mt-3">
        <ButtonLink variant="secondary" href={`/${locale}/practice`}>
          {tp('link')}
        </ButtonLink>
      </div>
      <h2 className="mb-3 mt-8 text-h2 font-semibold">{t('checklist')}</h2>
      <ul className="grid gap-4">
        {slots.map(({ type, slot }) => {
          const d = find(type, slot);
          const status = d?.status ?? 'missing';
          return (
            <li key={`${type}-${slot}`}>
              <Card as="section">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-h3 font-semibold">
                    {type === 'nid' ? t('nidTitle') : t('certTitle', { n: slot })}
                  </h3>
                  <StatusBadge tone={TONE[status]!} label={t(`status.${status}`)} />
                </div>
                {d?.nidLast4 ? <p className="mt-2">{t('lastDigits', { digits: d.nidLast4 })}</p> : null}
                {d && type === 'certificate' ? (
                  <p className="mt-2">{`${String(d.claim.title ?? '')} (${String(d.claim.year ?? '')})`}</p>
                ) : null}
                {status === 'needs_review' ? (
                  <p className="mt-2 text-muted-foreground">{t('needsNote')}</p>
                ) : null}
                {d?.hasFile ? (
                  <p className="mt-2">
                    <a className="text-primary underline" href={`/api/v1/me/documents/${d.id}/file`}>
                      {t('download')}
                    </a>
                  </p>
                ) : null}
                <UploadForm type={type} slot={slot} replacing={!!d} maxBytes={MAX_DOCUMENT_BYTES} />
              </Card>
            </li>
          );
        })}
      </ul>
      <h2 className="mb-3 mt-10 text-h2 font-semibold">{c('title')}</h2>
      <p className="mb-4 max-w-prose text-muted-foreground">{c('intro')}</p>
      {!checkIns.ok || checkIns.value.length === 0 ? (
        <EmptyState message={c('none')} />
      ) : (
        <ul className="grid gap-4">
          {checkIns.value.map((ci) => (
            <li key={ci.id}>
              <Card as="section">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-h3 font-semibold">{c('day', { day: ci.day })}</h3>
                  <StatusBadge tone={CHECKIN_TONE[ci.status]!} label={c(`status.${ci.status}`)} />
                </div>
                <div className="mt-3">
                  <ButtonLink
                    variant={ci.status === 'open' ? 'primary' : 'secondary'}
                    href={`/${locale}/me/onboarding/check-in/${ci.id}`}
                  >
                    {ci.status === 'open' ? c('answerNow') : c('view')}
                    <span className="sr-only"> {c('day', { day: ci.day })}</span>
                  </ButtonLink>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-10">
        <ChatPanel hrEmail={getContainer().assistant.hrContact} />
      </div>
    </>
  );
}
