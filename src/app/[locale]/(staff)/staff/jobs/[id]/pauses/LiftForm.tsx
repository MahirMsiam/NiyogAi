'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';

export function LiftForm({ jobId, pauseId }: { jobId: string; pauseId: string }) {
  const t = useTranslations('staff.pauses');
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10) return setError(t('reasonShort'));
    key.current ??= crypto.randomUUID();
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/v1/staff/jobs/${jobId}/pauses/${pauseId}/lift`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) router.refresh();
      else setError(res.status === 403 ? t('errorForbidden') : t('errorGeneric'));
    } catch {
      setError(t('errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex min-w-64 flex-col gap-2 py-2">
      <Input
        id={`lift-${pauseId}`}
        name="reason"
        label={t('liftReason')}
        helper={t('liftHelp')}
        error={error || undefined}
      />
      <Button type="submit" variant="secondary" loading={busy}>
        {t('confirm')}
      </Button>
    </form>
  );
}
