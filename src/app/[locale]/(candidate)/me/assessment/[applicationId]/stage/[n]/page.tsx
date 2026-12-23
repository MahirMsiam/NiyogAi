import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { MAX_WRITTEN_WORDS } from '@/modules/evaluation';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { currentUser } from '../../../../../../_session';
import { StageRunner } from './StageRunner';
import { VoiceRunner } from './VoiceRunner';
import { pageTitle } from '../../../../../../_title';

export const generateMetadata = pageTitle('assessment.title');

export default async function AssessmentStagePage({
  params,
}: PageProps<'/[locale]/me/assessment/[applicationId]/stage/[n]'>) {
  const { locale: raw, applicationId, n } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const base = `/${locale}/me/assessment/${applicationId}`;
  const user = await currentUser();
  if (!user) redirect(`/${locale}/sign-in?next=${encodeURIComponent(`${base}/stage/${n}`)}`);
  if (isStaff(user.role)) redirect(`/${locale}/staff/queue`);
  if (n !== '1' && n !== '2' && n !== '3') redirect(base);
  const stage = Number(n) as 1 | 2 | 3;
  const c = getContainer();
  const view = await c.assessment.get({ id: user.id }, applicationId, stage);
  // Not started, not yours, or already submitted: the overview explains where things stand.
  if (!view.ok || view.value.status !== 'in_progress') redirect(base);
  const v = view.value;
  const text = (q: (typeof v.questions)[number]) => (locale === 'bn' ? q.textBn : q.textEn);
  const common = {
    applicationId,
    deadlineAt: v.deadlineAt.toISOString(),
    serverNow: c.clock.now().getTime(),
    overviewHref: base,
  };

  if (stage === 3) {
    const asked = await c.accommodations.statusFor(user, applicationId);
    const accommodation = asked.ok ? asked.value : null;
    // HR approved a written alternative: stage 3 is then typed, like stage 2.
    if (accommodation !== 'approved')
      return (
        <VoiceRunner
          {...common}
          locale={locale}
          accommodation={accommodation}
          questions={v.questions.map((q) => ({
            id: q.id,
            text: text(q),
            uploaded: v.answers.some((a) => a.questionId === q.id && a.audio),
          }))}
        />
      );
  }

  return (
    <StageRunner
      {...common}
      stage={stage}
      maxWords={MAX_WRITTEN_WORDS}
      questions={v.questions.map((q) => ({
        id: q.id,
        text: text(q),
        options: (locale === 'bn' ? q.optionsBn : q.optionsEn) ?? [],
      }))}
      answers={v.answers}
    />
  );
}
