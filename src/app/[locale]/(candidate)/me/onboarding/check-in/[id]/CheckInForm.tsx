'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';

/** Four questions on a 1 to 5 scale. The server checks the answers, the notice tick and the state again. */
export function CheckInForm({
  id,
  questions,
  noticeRequired,
}: {
  id: string;
  questions: string[];
  noticeRequired: boolean;
}) {
  const t = useTranslations('checkins');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const answers = questions.map((_, i) => Number(f.get(`q${i + 1}`)));
    if (answers.some((n) => !(n >= 1 && n <= 5))) return setError(t('pickAll'));
    const understood = f.get('understood') === 'on';
    if (noticeRequired && !understood) return setError(t('errorNotice'));
    setError('');
    setBusy(true);
    key.current ??= crypto.randomUUID();
    // Not postJson: a 400 can be the notice or the answers, and only the problem's `reason` tells which.
    let status = 0;
    let reason = '';
    try {
      const res = await fetch(`/api/v1/me/check-ins/${id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ answers, ...(understood ? { understood: true } : {}) }),
      });
      status = res.status;
      if (status === 400) reason = String(((await res.json()) as { reason?: unknown }).reason ?? '');
    } catch {
      // Network or unreadable body: the status stays as it is and the generic message shows.
    }
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(
      status === 401
        ? t('errorSession')
        : status === 429
          ? t('errorRateLimited')
          : status === 409
            ? t('errorClosed')
            : status === 400 && reason === 'notice_required'
              ? t('errorNotice')
              : t('errorGeneric'),
    );
    setBusy(false);
    if (status === 409) router.refresh();
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <p id="scale" className="text-muted-foreground">
        {t('scale')}
      </p>
      {questions.map((q, i) => (
        <fieldset key={q} className="grid gap-2" aria-describedby="scale">
          <legend className="font-medium">{q}</legend>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <label
                key={n}
                className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-border px-3"
              >
                <input type="radio" name={`q${i + 1}`} value={n} />
                {n}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {noticeRequired ? (
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" name="understood" className="size-5" />
          {t('understand')}
        </label>
      ) : null}
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
      <div>
        <Button type="submit" loading={busy}>
          {t('submit')}
        </Button>
      </div>
    </form>
  );
}
