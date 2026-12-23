import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import type { Sheet } from '@/modules/scheduling';
import type { Locale } from '@/shared/kernel';
import { Card } from '@/ui/Card';
import { StatusBadge } from '@/ui/StatusBadge';
import { staffUser } from '../../_guard';
import { OutcomeForm } from './OutcomeForm';
import { ScoreSheet } from './ScoreSheet';
import { pageTitle } from '../../../../_title';

const CRITERIA = ['knowledge', 'communication', 'problem_solving', 'role_fit'] as const;
const tone = { advance: 'advance', borderline: 'borderline', decline: 'decline' } as const;

export const generateMetadata = pageTitle('staff.viva.title');

export default async function VivaBriefPage({ params }: PageProps<'/[locale]/staff/viva/[bookingId]'>) {
  const { locale: l, bookingId } = await params;
  const locale = l as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, tb, format, result] = await Promise.all([
    getTranslations('staff.viva'),
    getTranslations('staff.review.band'),
    getFormatter(),
    getContainer().scheduling.views.brief(user, bookingId),
  ]);
  if (!result.ok) {
    if (result.error.code === 'not_found') notFound();
    return <p role="alert">{t('forbidden')}</p>;
  }
  const b = result.value;
  const hr = user.role === 'hr_recruiter' || user.role === 'hr_admin';
  const isPanel = user.role === 'panel';
  const open = b.bookingStatus === 'active' && b.applicationStatus === 'viva_scheduled';
  // Only the slot's chair or HR sees the outcome form; the service refuses everyone else too.
  const canDecide = open && b.started && (hr || user.id === b.slot.chairUserId);
  const ready = b.scores.submittedCount === b.scores.panelSize;

  const sheet = (s: Sheet, title: string) => (
    <Card as="li" key={s.memberId}>
      <h3 className="font-semibold">{title}</h3>
      <dl className="mt-2 grid gap-1">
        {CRITERIA.map((c) => (
          <div key={c} className="flex justify-between gap-4">
            <dt>{t(`criteria.${c}`)}</dt>
            <dd>{format.number(s.ratings[c])}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-body-sm">
        {t('recommendation')}: {t(`rec.${s.recommendation}`)}
      </p>
      {s.comment ? <p className="mt-2 whitespace-pre-wrap">{s.comment}</p> : null}
    </Card>
  );

  return (
    <>
      <Link href={`/${locale}/staff/viva`} className="text-body-sm text-primary underline">
        ← {t('back')}
      </Link>
      <h1 className="mt-3 text-h1 font-bold">{t('briefTitle', { code: b.candidateCode })}</h1>
      <p className="mt-2 text-caption font-medium text-primary">{t('blindNote')}</p>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card as="section">
          <h2 className="text-h3 font-semibold">{t('candidateTitle')}</h2>
          <dl className="mt-3 grid gap-2">
            <div>
              <dt className="text-body-sm text-muted-foreground">{t('name')}</dt>
              <dd>{b.candidate.fullName}</dd>
            </div>
            <div>
              <dt className="text-body-sm text-muted-foreground">{t('phone')}</dt>
              <dd>{b.candidate.phone}</dd>
            </div>
            <div>
              <dt className="text-body-sm text-muted-foreground">{t('district')}</dt>
              <dd>{b.candidate.district}</dd>
            </div>
          </dl>
        </Card>
        <Card as="section">
          <h2 className="text-h3 font-semibold">{t('slotTitle')}</h2>
          <p className="mt-3">
            {format.dateTime(b.slot.startsAt, {
              dateStyle: 'full',
              timeStyle: 'short',
              timeZone: 'Asia/Dhaka',
            })}
          </p>
          <p>{t('location', { location: b.slot.location, room: b.slot.room })}</p>
          <h2 className="mt-5 text-h3 font-semibold">{t('assessmentTitle')}</h2>
          {b.assessment ? (
            <p className="mt-2 flex flex-wrap items-center gap-2">
              {t('assessmentBand')}:
              {b.assessment.aiBand ? (
                <StatusBadge tone={tone[b.assessment.aiBand]} label={tb(b.assessment.aiBand)} />
              ) : null}
              {b.assessment.score === null || b.assessment.score === undefined
                ? null
                : `${t('assessmentScore')}: ${format.number(b.assessment.score)}`}
            </p>
          ) : (
            <p className="mt-2 text-muted-foreground">{t('assessmentNone')}</p>
          )}
        </Card>
      </div>

      <p className="mt-6 font-medium">
        {t('progress', { done: b.scores.submittedCount, total: b.scores.panelSize })}
      </p>

      {isPanel ? (
        <section className="mt-4">
          <h2 className="mb-3 text-h2 font-semibold">{b.scores.own ? t('ownTitle') : t('sheetTitle')}</h2>
          {b.scores.own ? (
            <ul className="grid gap-4">{sheet(b.scores.own, t('submitted'))}</ul>
          ) : open && !b.started ? (
            <p role="status" className="text-muted-foreground">
              {t('notStarted')}
            </p>
          ) : open ? (
            <ScoreSheet bookingId={bookingId} />
          ) : null}
        </section>
      ) : null}

      <section className="mt-8">
        <h2 className="mb-3 text-h2 font-semibold">{t('othersTitle')}</h2>
        {b.scores.others ? (
          <ul className="grid gap-4">{b.scores.others.map((s, i) => sheet(s, t('member', { n: i + 1 })))}</ul>
        ) : (
          <p className="text-muted-foreground">{isPanel ? t('othersHidden') : t('othersHiddenHr')}</p>
        )}
      </section>

      {open && !b.started && !isPanel ? (
        <p role="status" className="mt-8 text-muted-foreground">
          {t('notStarted')}
        </p>
      ) : null}

      {canDecide ? (
        <section className="mt-8">
          <h2 className="mb-3 text-h2 font-semibold">{t('outcomeTitle')}</h2>
          <OutcomeForm bookingId={bookingId} ready={ready} />
        </section>
      ) : null}
    </>
  );
}
