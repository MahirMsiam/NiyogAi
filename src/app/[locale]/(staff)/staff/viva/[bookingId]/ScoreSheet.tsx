'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { postJson } from '@/ui/post-json';

const CRITERIA = ['knowledge', 'communication', 'problem_solving', 'role_fit'] as const;
const RECS = ['advance', 'hold', 'not_advance'] as const;

/** One member's independent sheet. The server accepts it once and never lets it change. */
export function ScoreSheet({ bookingId }: { bookingId: string }) {
  const t = useTranslations('staff.viva');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ratings = Object.fromEntries(CRITERIA.map((c) => [c, Number(f.get(c))]));
    if (Object.values(ratings).some((n) => !(n >= 1 && n <= 5))) return setError(t('pickAll'));
    setError('');
    setBusy(true);
    key.current ??= crypto.randomUUID();
    const status = await postJson(
      `/api/v1/staff/bookings/${bookingId}/scores`,
      { ratings, comment: String(f.get('comment') ?? ''), recommendation: String(f.get('recommendation')) },
      key.current,
    );
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(t('errorSubmit'));
    setBusy(false);
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <p className="text-muted-foreground">{t('sheetIntro')}</p>
      {CRITERIA.map((c) => (
        <fieldset key={c} className="grid gap-2">
          <legend className="font-medium">{t(`criteria.${c}`)}</legend>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <label
                key={n}
                className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-border px-3"
              >
                <input type="radio" name={c} value={n} />
                {n}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <Field id="comment" label={t('comment')} helper={t('commentHelp')}>
        <textarea
          id="comment"
          name="comment"
          rows={4}
          maxLength={2000}
          aria-describedby="comment-help"
          className="min-h-11 w-full rounded-sm border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <Select
        id="recommendation"
        label={t('recommendation')}
        helper={t('recommendationHelp')}
        options={RECS.map((r) => ({ value: r, label: t(`rec.${r}`) }))}
      />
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
