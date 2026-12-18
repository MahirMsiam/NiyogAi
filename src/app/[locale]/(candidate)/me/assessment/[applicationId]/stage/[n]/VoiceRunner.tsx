'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/ui/Button';
import { StageTimer } from '@/ui/StageTimer';
import { VoiceRecorder } from '@/ui/VoiceRecorder';
import { sendWithProgress } from '@/ui/send-with-progress';

type Status = 'pending' | 'approved' | 'rejected' | null;

const extensionOf = (mime: string) => (mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm');

/** Full-screen stage 3: one recorder per question. The server owns the clock; the text is always shown. */
export function VoiceRunner({
  applicationId,
  locale,
  deadlineAt,
  serverNow,
  overviewHref,
  questions,
  accommodation,
}: {
  applicationId: string;
  locale: string;
  deadlineAt: string;
  /** Server time when the page was rendered, to correct for a wrong device clock. */
  serverNow: number;
  overviewHref: string;
  questions: { id: string; text: string; uploaded: boolean }[];
  accommodation: Status;
}) {
  const t = useTranslations('assessment');
  const router = useRouter();
  const [offset] = useState(() => serverNow - Date.now());
  const [done, setDone] = useState(() => new Set(questions.filter((q) => q.uploaded).map((q) => q.id)));
  const [submitting, setSubmitting] = useState<'submit' | 'expired' | null>(null);
  const [error, setError] = useState('');
  const [asked, setAsked] = useState<Status>(accommodation);
  const [asking, setAsking] = useState(false);
  const base = `/api/v1/applications/${applicationId}`;
  const allDone = questions.every((q) => done.has(q.id));

  const labels = {
    listen: t('voice.listen'),
    needsPermission: t('voice.needsPermission'),
    allow: t('voice.allow'),
    denied: t('voice.denied'),
    tryAgain: t('voice.tryAgain'),
    requestWritten: t('voice.requestWritten'),
    record: t('voice.record'),
    stop: t('voice.stop'),
    reRecord: t('voice.reRecord'),
    ready: t('voice.ready'),
    recording: t('voice.recording'),
    elapsed: (seconds: number, max: number) => t('voice.elapsed', { seconds, max }),
    level: t('voice.level'),
    recorded: t('voice.recorded'),
    playback: t('voice.playback'),
    submit: t('voice.submit'),
    uploading: t('voice.uploading'),
    uploaded: t('voice.uploaded'),
    failed: t('voice.failed'),
    retry: t('voice.retry'),
    micError: t('voice.micError'),
    notSaved: t('voice.notSaved'),
  };

  async function upload(qid: string, blob: Blob, key: string, onProgress: (percent: number) => void) {
    const form = new FormData();
    form.append('audio', new File([blob], `answer.${extensionOf(blob.type)}`, { type: blob.type }));
    const res = await sendWithProgress('PUT', `${base}/assessment/stages/3/responses/${qid}/audio`, form, {
      headers: { 'idempotency-key': key },
      onProgress,
    });
    return { ok: res.ok };
  }

  async function finish(reason: 'submit' | 'expired') {
    if (submitting) return;
    setSubmitting(reason);
    setError('');
    try {
      const res = await fetch(`${base}/assessment/stages/3/submit`, { method: 'POST' });
      if (res.ok || reason === 'expired') return router.push(overviewHref);
      setError(res.status === 409 ? t('submitClosed') : t('submitError'));
    } catch {
      if (reason === 'expired') return router.push(overviewHref);
      setError(t('submitError'));
    }
    setSubmitting(null);
  }

  async function requestWritten() {
    setAsking(true);
    try {
      const res = await fetch(`${base}/accommodations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: t('voice.writtenNote') }),
      });
      if (res.ok) setAsked(((await res.json()) as { status: Status }).status);
    } finally {
      setAsking(false);
    }
  }

  async function recheck() {
    setAsking(true);
    try {
      const res = await fetch(`${base}/accommodations`);
      const status = res.ok ? ((await res.json()) as { status: Status }).status : null;
      setAsked(status);
      // Approved: the page now serves the typed version of this stage.
      if (status === 'approved') router.refresh();
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <h1 className="text-h3 font-semibold">{t('stageTitle.3')}</h1>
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
      <main id="main" className="mx-auto grid max-w-[720px] gap-6 px-4 py-6">
        <p>{t('stageIntro')}</p>
        {questions.map((q, i) => (
          <section
            key={q.id}
            aria-label={t('mcqPosition', { n: i + 1, total: questions.length })}
            className="grid gap-2"
          >
            <p className="text-body-sm text-muted-foreground">
              {t('mcqPosition', { n: i + 1, total: questions.length })}
            </p>
            {done.has(q.id) && q.uploaded ? (
              // Reloaded after the server already had it: nothing left to record.
              <>
                <p lang={locale} className="text-h3 font-medium">
                  {q.text}
                </p>
                <p role="status">{t('voice.uploaded')}</p>
              </>
            ) : (
              <VoiceRecorder
                applicationId={applicationId}
                questionId={q.id}
                question={q.text}
                locale={locale}
                upload={(blob, key, onProgress) => upload(q.id, blob, key, onProgress)}
                onUploaded={() => setDone((d) => new Set(d).add(q.id))}
                onRequestWritten={asked ? undefined : () => void requestWritten()}
                labels={labels}
              />
            )}
          </section>
        ))}
        {asked ? (
          <div role="status" className="grid gap-2 rounded-md border border-border bg-primary-soft p-3">
            <p>{t(`voice.accommodation.${asked}`)}</p>
            {asked === 'pending' ? (
              <div>
                <Button variant="secondary" type="button" onClick={() => void recheck()} loading={asking}>
                  {t('voice.accommodation.check')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
        <div role="alert" className="font-medium text-danger">
          {error ? <p>{error}</p> : null}
          {submitting === 'expired' ? <p>{t('expired')}</p> : null}
        </div>
        <div className="grid gap-2">
          {allDone ? null : <p className="text-body-sm text-muted-foreground">{t('voice.answerAll')}</p>}
          <div>
            <Button
              onClick={() => void finish('submit')}
              disabled={!allDone}
              loading={submitting === 'submit'}
            >
              {submitting === 'submit' ? t('submitting') : t('submit')}
            </Button>
          </div>
        </div>
      </main>
    </div>
  );
}
