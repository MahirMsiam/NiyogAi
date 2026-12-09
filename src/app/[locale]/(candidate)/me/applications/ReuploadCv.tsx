'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { FileUpload, cvProblem } from '@/ui/FileUpload';
import { sendWithProgress } from '@/ui/send-with-progress';

/** Candidate fixes a CV we could not read (`needs_text_cv`). The server re-checks everything. */
export function ReuploadCv({
  applicationId,
  maxCvBytes,
  active,
}: {
  applicationId: string;
  maxCvBytes: number;
  /** The application is still `needs_text_cv`. Stays mounted afterwards so the confirmation survives the refresh. */
  active: boolean;
}) {
  const t = useTranslations('me.reupload');
  const ta = useTranslations('apply');
  const router = useRouter();
  const cv = useRef<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // Evaluation runs in the background: keep refreshing until the status leaves needs_text_cv.
  useEffect(() => {
    if (!done || !active) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [done, active, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const problem = cv.current ? cvProblem(cv.current, maxCvBytes) : 'none';
    const error =
      problem === 'none'
        ? ta('cvRequired')
        : problem
          ? ta(problem === 'type' ? 'cvTypeError' : 'cvSizeError')
          : '';
    setFileError(error);
    if (error || !cv.current) {
      if (error) setMessage({ kind: 'error', text: error });
      document.getElementById(`cv-${applicationId}`)?.focus();
      return;
    }
    const body = new FormData();
    body.set('cv', cv.current);
    setBusy(true);
    setProgress(0);
    try {
      const res = await sendWithProgress('PUT', `/api/v1/applications/${applicationId}/cv`, body, {
        onProgress: setProgress,
      });
      // 409: a retried PUT after the first one committed, so the CV is already in.
      if (res.ok || res.status === 409) {
        setDone(true);
        setMessage({ kind: 'success', text: t('success') });
        router.refresh();
        return;
      }
      setMessage({
        kind: 'error',
        text:
          res.status === 401
            ? ta('errorSession')
            : res.status === 429
              ? ta('errorRateLimited')
              : res.status === 400
                ? t('errorRejected')
                : t('errorGeneric'),
      });
    } catch {
      setMessage({ kind: 'error', text: t('errorGeneric') });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  if (!active && !done) return null;

  // The live regions keep their place in the tree when the form goes away, so the confirmation is announced.
  return (
    <div className="mt-4 grid gap-3">
      {done ? null : (
        <form onSubmit={submit} noValidate className="grid gap-3">
          <FileUpload
            id={`cv-${applicationId}`}
            label={t('label')}
            helper={ta('cvHint')}
            error={fileError}
            maxBytes={maxCvBytes}
            progress={progress}
            labels={{
              selected: (name, kb) => ta('cvSelected', { name, size: kb }),
              remove: ta('cvRemove'),
              drop: ta('cvDrop'),
              progress: ta('cvProgress'),
            }}
            onChange={(f) => {
              cv.current = f;
              setFileError('');
            }}
          />
          <div>
            <Button type="submit" loading={busy}>
              {busy ? t('submitting') : t('submit')}
            </Button>
          </div>
        </form>
      )}
      <div role="status" aria-live="polite">
        {message?.kind === 'success' ? <p className="font-medium text-success">{message.text}</p> : null}
      </div>
      <div role="alert">
        {message?.kind === 'error' ? <p className="font-medium text-danger">{message.text}</p> : null}
      </div>
    </div>
  );
}
