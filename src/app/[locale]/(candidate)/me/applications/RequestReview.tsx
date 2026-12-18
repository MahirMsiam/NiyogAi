'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';

/** DEC-04: a declined candidate asks for a person to look again; the server decides if it is allowed. */
export function RequestReview({ applicationId }: { applicationId: string }) {
  const t = useTranslations('me.review');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'closed' | 'error'>('idle');
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = String(new FormData(e.currentTarget).get('message') ?? '').trim();
    if (!message) return;
    key.current ??= crypto.randomUUID();
    setState('busy');
    try {
      const res = await fetch(`/api/v1/applications/${applicationId}/review-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ message }),
      });
      setState(res.ok ? 'sent' : res.status === 409 ? 'closed' : 'error');
    } catch {
      setState('error');
    }
  }

  if (state === 'sent') return <p className="mt-3">{t('sent')}</p>;
  return (
    <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-3">
      <p>{t('intro')}</p>
      <Input id={`message-${applicationId}`} name="message" label={t('label')} required />
      {state === 'closed' ? <p role="alert">{t('closed')}</p> : null}
      {state === 'error' ? <p role="alert">{t('error')}</p> : null}
      <div>
        <Button type="submit" variant="secondary" loading={state === 'busy'}>
          {t('send')}
        </Button>
      </div>
    </form>
  );
}
