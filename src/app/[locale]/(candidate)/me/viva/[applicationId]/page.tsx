import { redirect } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { ButtonLink } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { currentUser } from '../../../../_session';
import { BookingPicker } from './BookingPicker';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('viva.title');

export default async function VivaBookingPage({ params }: PageProps<'/[locale]/me/viva/[applicationId]'>) {
  const { locale: raw, applicationId } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/me/viva/${applicationId}`)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/viva`);
  const { scheduling } = getContainer();
  const [t, format, view, free] = await Promise.all([
    getTranslations('viva'),
    getFormatter(),
    scheduling.views.candidateBooking(user, applicationId),
    scheduling.bookings.openSlots(user, applicationId),
  ]);
  const back = (
    <div className="mt-4">
      <ButtonLink variant="secondary" href={`/${locale}/me/applications`}>
        {t('back')}
      </ButtonLink>
    </div>
  );
  const open = view.ok && (view.value.status === 'viva_invited' || view.value.booking !== null);
  if (!view.ok || !open)
    return (
      <>
        <EmptyState message={t('noAccess')} />
        {back}
      </>
    );
  const when = (d: Date) =>
    format.dateTime(d, { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
  const where = (s: { location: string; room: string }) =>
    t('location', { location: s.location, room: s.room });
  const { booking } = view.value;
  const slots = (free.ok ? free.value : []).map((s) => ({
    id: s.id,
    when: when(s.startsAt),
    where: where(s),
  }));
  return (
    <>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mt-2 max-w-prose">{t('intro')}</p>
      {booking ? (
        <div className="mt-6 grid gap-4">
          <Card as="section">
            <h2 className="text-h3 font-semibold">{t('current')}</h2>
            <dl className="mt-3 grid gap-2">
              <div>
                <dt className="text-body-sm text-muted-foreground">{t('when')}</dt>
                <dd>{when(booking.slot.startsAt)}</dd>
              </div>
              <div>
                <dt className="text-body-sm text-muted-foreground">{t('where')}</dt>
                <dd>{where(booking.slot)}</dd>
              </div>
            </dl>
          </Card>
          <Card as="section">
            <h2 className="text-h3 font-semibold">{t('rescheduleTitle')}</h2>
            <p className="mt-1 text-body-sm text-muted-foreground">
              {booking.canReschedule ? t('rescheduleNote') : t('rescheduleLocked')}
            </p>
            {booking.canReschedule && slots.length > 0 ? (
              <div className="mt-3">
                <BookingPicker applicationId={applicationId} bookingId={booking.id} slots={slots} />
              </div>
            ) : null}
          </Card>
        </div>
      ) : (
        <section className="mt-6">
          <h2 className="mb-3 text-h3 font-semibold">{t('chooseTitle')}</h2>
          {slots.length === 0 ? (
            <EmptyState message={t('noSlots')} />
          ) : (
            <BookingPicker applicationId={applicationId} slots={slots} />
          )}
        </section>
      )}
      {back}
    </>
  );
}
