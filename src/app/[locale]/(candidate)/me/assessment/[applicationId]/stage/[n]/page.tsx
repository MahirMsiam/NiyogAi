import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { MAX_WRITTEN_WORDS } from '@/modules/evaluation';
import { isStaff } from '@/modules/identity';
import type { Locale } from '@/shared/kernel';
import { currentUser } from '../../../../../../_session';
import { StageRunner } from './StageRunner';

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
  // Stage 3 is the voice page (a later task); anything else is not a stage.
  if (n !== '1' && n !== '2') redirect(base);
  const stage = Number(n) as 1 | 2;
  const view = await getContainer().assessment.get({ id: user.id }, applicationId, stage);
  // Not started, not yours, or already submitted: the overview explains where things stand.
  if (!view.ok || view.value.status !== 'in_progress') redirect(base);
  const v = view.value;
  return (
    <StageRunner
      applicationId={applicationId}
      stage={stage}
      deadlineAt={v.deadlineAt.toISOString()}
      serverNow={getContainer().clock.now().getTime()}
      maxWords={MAX_WRITTEN_WORDS}
      overviewHref={base}
      questions={v.questions.map((q) => ({
        id: q.id,
        text: locale === 'bn' ? q.textBn : q.textEn,
        options: (locale === 'bn' ? q.optionsBn : q.optionsEn) ?? [],
      }))}
      answers={v.answers}
    />
  );
}
