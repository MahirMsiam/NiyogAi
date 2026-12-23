'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { pendingAudio } from '@/ui/pending-audio';
import { VoiceRecorder } from '@/ui/VoiceRecorder';
import { sendWithProgress } from '@/ui/send-with-progress';

type Q = { id: string; text: string };
type Ratings = { relevance: number; reasoning: number; example: number };
type Feedback = { strengths: string[]; improvements: string[] };
type Answer =
  | { status: 'retry' | 'busy' | 'unavailable' }
  | { status: 'next'; answered: number }
  | { status: 'scored'; ratings: Ratings; feedback: Feedback };

// The recorder keeps a clip on the device until the upload succeeds; practice clips must not outlive their session.
const forgetClips = () => void pendingAudio.deletePrefix('practice-').catch(() => undefined);

const extensionOf = (mime: string) => (mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm');

/** Choose a role, answer three spoken questions, read the feedback. Everything is shown as plain text. */
export function PracticeRunner({
  locale,
  families,
  resume,
}: {
  locale: 'bn' | 'en';
  families: { id: string; label: string }[];
  resume: { id: string; questions: Q[]; answered: number } | null;
}) {
  const t = useTranslations('practice');
  const a = useTranslations('assessment');
  const [family, setFamily] = useState(families[0]!.id);
  const [session, setSession] = useState<{ id: string; questions: Q[] } | null>(resume);
  const [index, setIndex] = useState(resume?.answered ?? 0);
  const [attempt, setAttempt] = useState(0); // a new recorder for a retry
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<Extract<Answer, { status: 'scored' }> | null>(null);
  const [starting, setStarting] = useState(false);
  const last = useRef<Answer | null>(null);

  useEffect(forgetClips, []);

  const labels = {
    listen: a('voice.listen'),
    needsPermission: t('needsPermission'),
    allow: a('voice.allow'),
    denied: a('voice.denied'),
    tryAgain: a('voice.tryAgain'),
    requestWritten: a('voice.requestWritten'),
    record: a('voice.record'),
    stop: a('voice.stop'),
    reRecord: a('voice.reRecord'),
    ready: a('voice.ready'),
    recording: a('voice.recording'),
    elapsed: (seconds: number, max: number) => a('voice.elapsed', { seconds, max }),
    level: a('voice.level'),
    recorded: a('voice.recorded'),
    playback: a('voice.playback'),
    submit: a('voice.submit'),
    uploading: a('voice.uploading'),
    uploaded: a('voice.uploaded'),
    failed: a('voice.failed'),
    retry: a('voice.retry'),
    micError: a('voice.micError'),
    notSaved: a('voice.notSaved'),
  };

  async function start() {
    setStarting(true);
    setNotice('');
    try {
      const res = await fetch('/api/v1/practice/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ family, lang: locale }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        status?: string;
        sessionId?: string;
        questions?: Q[];
      };
      if (res.ok && body.status === 'over_cap') setNotice(t('overCap'));
      else if (res.ok && body.sessionId && body.questions) {
        setSession({ id: body.sessionId, questions: body.questions });
        window.history.replaceState(null, '', `?session=${body.sessionId}`);
        setIndex(0);
        setAttempt(0);
        setResult(null);
      } else setNotice(t('startError'));
    } catch {
      setNotice(t('startError'));
    }
    setStarting(false);
  }

  async function upload(qid: string, blob: Blob, key: string, onProgress: (percent: number) => void) {
    const form = new FormData();
    form.append('questionId', qid);
    form.append('lang', locale);
    form.append('audio', new File([blob], `answer.${extensionOf(blob.type)}`, { type: blob.type }));
    const res = await sendWithProgress('POST', `/api/v1/practice/sessions/${session!.id}/answers`, form, {
      headers: { 'idempotency-key': key },
      onProgress,
    });
    let body = res.ok ? (res.json as Answer) : null;
    // A proxy timeout can lose the reply to the last answer: ask the server whether it was scored.
    if (res.status === 409 && index === session!.questions.length - 1) {
      const view = await fetch(`/api/v1/practice/sessions/${session!.id}`)
        .then((r) =>
          r.ok ? (r.json() as Promise<{ status: string; ratings: Ratings; feedback: Feedback }>) : null,
        )
        .catch(() => null);
      if (view?.status === 'scored')
        body = { status: 'scored', ratings: view.ratings, feedback: view.feedback };
    }
    last.current = body;
    if (!body) setNotice(t('answerError'));
    return { ok: body !== null };
  }

  // Runs when the recorder says the server has the answer; the reply decides what comes next.
  function afterAnswer() {
    const r = last.current;
    setNotice('');
    if (r?.status === 'next') setIndex(r.answered);
    else if (r?.status === 'scored') setResult(r);
    else if (r?.status === 'unavailable') setNotice(t('unavailable'));
    else {
      if (r?.status === 'retry') setNotice(t('retry'));
      if (r?.status === 'busy') setNotice(t('busy'));
      setAttempt((n) => n + 1);
    }
    if (r?.status === 'scored' || r?.status === 'unavailable') forgetClips();
    if (r?.status === 'unavailable') setSession(null);
  }

  if (result)
    return (
      <section className="mt-8 grid gap-4" aria-labelledby="fb">
        <h2 id="fb" className="text-h2 font-semibold">
          {t('feedbackTitle')}
        </h2>
        <p className="text-body-sm text-muted-foreground">{t('feedbackNote')}</p>
        <Card as="div">
          <h3 className="font-semibold">{t('strengths')}</h3>
          <ul className="mt-2 list-disc pl-5">
            {result.feedback.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          <h3 className="mt-4 font-semibold">{t('improvements')}</h3>
          <ul className="mt-2 list-disc pl-5">
            {result.feedback.improvements.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          <h3 className="mt-4 font-semibold">{t('ratings')}</h3>
          <ul className="mt-2">
            {(['relevance', 'reasoning', 'example'] as const).map((k) => (
              <li key={k}>
                {t(`rating.${k}`)}: {t('ratingValue', { n: result.ratings[k] })}
              </li>
            ))}
          </ul>
        </Card>
        <div>
          <Button
            onClick={() => {
              setResult(null);
              setSession(null);
            }}
          >
            {t('again')}
          </Button>
        </div>
      </section>
    );

  const q = session?.questions[index];
  return (
    <section className="mt-8 grid gap-4">
      {session && q ? (
        <>
          <p className="text-body-sm text-muted-foreground">
            {t('question', { n: index + 1, total: session.questions.length })}
          </p>
          <VoiceRecorder
            // The session id and attempt only name the local copy of the recording on this device.
            applicationId={`practice-${session.id}-${attempt}`}
            questionId={q.id}
            question={q.text}
            locale={locale}
            upload={(blob, key, onProgress) => upload(q.id, blob, key, onProgress)}
            onUploaded={afterAnswer}
            labels={labels}
          />
        </>
      ) : (
        <>
          <fieldset className="grid gap-2">
            <legend className="font-medium">{t('pick')}</legend>
            {families.map((f) => (
              <label key={f.id} className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="family"
                  value={f.id}
                  checked={family === f.id}
                  onChange={() => setFamily(f.id)}
                />
                {f.label}
              </label>
            ))}
          </fieldset>
          <div>
            <Button onClick={() => void start()} loading={starting}>
              {t('start')}
            </Button>
          </div>
        </>
      )}
      <div role="status" className="font-medium">
        {notice ? <p>{notice}</p> : null}
      </div>
    </section>
  );
}
