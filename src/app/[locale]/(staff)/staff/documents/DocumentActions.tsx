'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { postJson } from '@/ui/post-json';

/** Open the scan (audited by the server), accept with a reason, or ask for a new copy. The service checks every rule again. */
export function DocumentActions({ id, label }: { id: string; label: string }) {
  const t = useTranslations('staff.documents');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function send(body: unknown) {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const status = await postJson(`/api/v1/staff/documents/${id}/review`, body, key.current);
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(status === 403 ? t('errorForbidden') : status === 409 ? t('errorConflict') : t('errorGeneric'));
    setBusy(false);
    if (status === 409) router.refresh();
  }

  return (
    <div className="grid min-w-64 gap-2">
      <a className="text-primary underline" href={`/api/v1/staff/documents/${id}/file`}>
        {t('view')}
        <span className="sr-only"> {label}</span>
      </a>
      <p className="text-body-sm text-muted-foreground">{t('viewNote')}</p>
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim().length < 10) return setError(t('reasonShort'));
          void send({ action: 'accept', reason: reason.trim() });
        }}
      >
        <Input
          id={`reason-${id}`}
          label={t('reasonLabel')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={1000}
          autoComplete="off"
        />
        <div>
          <Button type="submit" size="sm" loading={busy}>
            {t('accept')}
            <span className="sr-only"> {label}</span>
          </Button>
        </div>
      </form>
      <div>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => send({ action: 'request_new' })}>
          {t('requestNew')}
          <span className="sr-only"> {label}</span>
        </Button>
      </div>
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
    </div>
  );
}
