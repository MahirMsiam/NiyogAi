import { redirect } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { StatusBadge } from '@/ui/StatusBadge';
import { currentUser } from '../../../../_session';
import { OfferActions } from './OfferActions';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('offers.title');

export default async function OfferPage({ params }: PageProps<'/[locale]/me/offers/[id]'>) {
  const { locale: raw, id } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/me/offers/${id}`)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/offers`);
  const [t, format, view] = await Promise.all([
    getTranslations('offers'),
    getFormatter(),
    getContainer().onboarding.offers.getForCandidate(user, id),
  ]);
  const back = (
    <div className="print-hide mt-4">
      <ButtonLink variant="secondary" href={`/${locale}/me/applications`}>
        {t('back')}
      </ButtonLink>
    </div>
  );
  if (!view.ok)
    return (
      <>
        <EmptyState message={t('noAccess')} />
        {back}
      </>
    );
  const { offer, letter } = view.value;
  const date = (d: Date) => format.dateTime(d, { dateStyle: 'long', timeZone: 'Asia/Dhaka' });
  const tone = { approved: 'action', accepted: 'advance', declined: 'decline', expired: 'decline' } as const;
  const status = offer.status as keyof typeof tone;
  return (
    <>
      <div className="print-hide flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-bold">{t('title')}</h1>
        <StatusBadge tone={tone[status]} label={t(`status.${status}`)} />
      </div>
      <section
        aria-label={t('letterLabel')}
        className="offer-letter-box mt-6 rounded-md border border-border bg-surface p-5"
      >
        <article className="offer-letter" data-version={letter.version} lang={letter.locale}>
          <h1>{letter.heading}</h1>
          <p>
            <em>{letter.note}</em>
          </p>
          <p>{letter.greeting}</p>
          <p>{letter.body}</p>
          <table>
            <tbody>
              {letter.rows.map((r) => (
                <tr key={r.label}>
                  <th>{r.label}</th>
                  <td>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      </section>
      <div className="print-hide mt-6 grid gap-4">
        {offer.expiresAt && status === 'approved' ? (
          <p className="text-muted-foreground">{t('expires', { date: date(offer.expiresAt) })}</p>
        ) : null}
        {status === 'approved' ? <OfferActions offerId={offer.id} /> : null}
        {status === 'accepted' && offer.acceptedAt ? (
          <p role="status">{t('acceptedNote', { date: date(offer.acceptedAt) })}</p>
        ) : null}
        {status === 'declined' ? <p role="status">{t('declinedNote')}</p> : null}
        {status === 'expired' ? <p role="status">{t('expiredNote')}</p> : null}
      </div>
      {back}
    </>
  );
}
