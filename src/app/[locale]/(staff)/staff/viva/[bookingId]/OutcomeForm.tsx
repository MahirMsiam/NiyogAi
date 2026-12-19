'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { postJson } from '@/ui/post-json';

/** Rendered by the page only for the slot's chair or HR. The server checks the same rule again. */
export function OutcomeForm({ bookingId, ready }: { bookingId: string; ready: boolean }) {
  const t = useTranslations('staff.viva');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function send(path: string, body: unknown) {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const status = await postJson(`/api/v1/staff/bookings/${bookingId}/${path}`, body, key.current);
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(t('errorOutcome'));
    setBusy(false);
  }

  function record(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const reason = String(f.get('reason') ?? '').trim();
    if (reason.length < 10) return setError(t('reasonShort'));
    return send('outcome', { outcome: String(f.get('outcome')), reason });
  }

  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground">{ready ? t('outcomeIntro') : t('outcomeWaiting')}</p>
      {ready ? (
        <form onSubmit={record} noValidate className="grid max-w-xl gap-4">
          <Select
            id="outcome"
            label={t('outcomeChoice')}
            options={[
              { value: 'selected', label: t('selected') },
              { value: 'not_selected', label: t('not_selected') },
            ]}
          />
          <Input id="reason" label={t('reason')} helper={t('reasonHelp')} required />
          <div>
            <Button type="submit" loading={busy}>
              {t('record')}
            </Button>
          </div>
        </form>
      ) : null}
      <div>
        <Button variant="secondary" loading={busy} onClick={() => send('no-show', {})}>
          {t('noShow')}
        </Button>
      </div>
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
    </div>
  );
}
