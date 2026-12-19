'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { QuestionCard } from '@/ui/QuestionCard';
import { StageTimer } from '@/ui/StageTimer';
import { useAssessmentSignals } from '@/ui/assessment-signals';
import { countWords } from '@/shared/kernel/words';

type Answer = { questionId: string; choice?: number; text?: string };
type Question = { id: string; text: string; options: string[] };
type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/** Full-screen stage 1 (knowledge test) or stage 2 (written task). The server owns the clock and the marks. */
export function StageRunner({
  applicationId,
  stage,
  deadlineAt,
  serverNow,
  maxWords,
  overviewHref,
  questions,
  answers: initial,
}: {
  applicationId: string;
  stage: 1 | 2 | 3;
  deadlineAt: string;
  /** Server time when the page was rendered, to correct for a wrong device clock. */
  serverNow: number;
  maxWords: number;
  overviewHref: string;
  questions: Question[];
  answers: Answer[];
}) {
  const t = useTranslations('assessment');
  const router = useRouter();
  const [answers, setAnswers] = useState(() => new Map(initial.map((a) => [a.questionId, a])));
  const dirty = useRef(new Set<string>());
  const latest = useRef(answers);
  const inflight = useRef<Promise<void> | null>(null);
  const [offset] = useState(() => serverNow - Date.now());
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [submitting, setSubmitting] = useState<'submit' | 'expired' | null>(null);
  const [error, setError] = useState('');
  const url = `/api/v1/applications/${applicationId}/assessment/stages/${stage}`;

  const { flush, recordPaste } = useAssessmentSignals({
    isDirty: () => dirty.current.size > 0,
    save: (signals) => {
      const sending = [...dirty.current].map((id) => latest.current.get(id)!);
      setSaveState('saving');
      const run = (async () => {
        const res = await fetch(url, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            answers: sending,
            integrity: { pastes: signals.pastes, tabSwitches: signals.hidden },
          }),
        });
        if (!res.ok) throw new Error(String(res.status));
        // An answer edited while this request was out stays dirty for the next save.
        for (const a of sending)
          if (latest.current.get(a.questionId) === a) dirty.current.delete(a.questionId);
        setSaveState('saved');
      })().catch((e) => {
        setSaveState('failed');
        throw e;
      });
      inflight.current = run;
      return run;
    },
  });

  function change(a: Answer) {
    const next = new Map(latest.current).set(a.questionId, a);
    latest.current = next;
    dirty.current.add(a.questionId);
    setAnswers(next);
  }

  async function finish(reason: 'submit' | 'expired') {
    if (submitting) return;
    setSubmitting(reason);
    setError('');
    await inflight.current?.catch(() => {});
    await flush();
    // On expiry the server decides what still counts; otherwise keep the answers here and say so.
    if (reason === 'submit' && dirty.current.size > 0) {
      setSubmitting(null);
      setError(t('submitError'));
      return;
    }
    try {
      const res = await fetch(`${url}/submit`, { method: 'POST' });
      if (res.ok || reason === 'expired') return router.push(overviewHref);
      setError(res.status === 409 ? t('submitClosed') : t('submitError'));
    } catch {
      if (reason === 'expired') return router.push(overviewHref);
      setError(t('submitError'));
    }
    setSubmitting(null);
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <h1 className="text-h3 font-semibold">{t(`stageTitle.${stage}`)}</h1>
        <StageTimer
          deadlineAt={deadlineAt}
          serverOffsetMs={offset}
          labels={{
            timeLeft: t('timeLeft'),
            warning: t('timerWarning'),
            critical: t('timerCritical'),
            expired: t('timerExpired'),
            announceWarning: t('announceWarning'),
            announceCritical: t('announceCritical'),
          }}
          onExpire={() => void finish('expired')}
        />
      </header>
      <main id="main" className="mx-auto grid max-w-[720px] gap-4 px-4 py-6">
        <p>{t('stageIntro')}</p>
        <p className="rounded-md border border-border bg-primary-soft p-3 text-body-sm">
          {t('integrityNotice')}
        </p>
        {questions.map((q, i) => {
          const a = answers.get(q.id);
          const common = {
            id: q.id,
            position: t('mcqPosition', { n: i + 1, total: questions.length }),
            prompt: q.text,
            disabled: submitting !== null,
          };
          return stage === 1 ? (
            <QuestionCard
              key={q.id}
              {...common}
              kind="mcq"
              options={q.options.map((text, k) => ({ id: String(k), text }))}
              value={a?.choice === undefined ? null : String(a.choice)}
              onChange={(id) => {
                change({ questionId: q.id, choice: Number(id) });
                void flush(); // a choice is one click: save it now
              }}
            />
          ) : (
            <QuestionCard
              key={q.id}
              {...common}
              kind="written"
              value={a?.text ?? ''}
              maxWords={maxWords}
              wordCount={countWords(a?.text ?? '')}
              labels={{
                answer: t('answerLabel'),
                wordCount: (count, max) => t('wordCount', { count, max }),
                overLimit: (max) => t('overLimit', { max }),
              }}
              onChange={(text) => change({ questionId: q.id, text })}
              onBlur={() => void flush()}
              onPaste={recordPaste}
            />
          );
        })}
        <div role="status" aria-live="polite" className="text-body-sm text-muted-foreground">
          {saveState === 'saving' ? t('saving') : saveState === 'saved' ? t('saved') : ''}
        </div>
        <div role="alert" className="font-medium text-danger">
          {saveState === 'failed' ? t('saveFailed') : ''}
          {error ? <p>{error}</p> : null}
          {submitting === 'expired' ? <p>{t('expired')}</p> : null}
        </div>
        <div>
          <Button onClick={() => void finish('submit')} loading={submitting === 'submit'}>
            {submitting === 'submit' ? t('submitting') : t('submit')}
          </Button>
        </div>
      </main>
    </div>
  );
}
