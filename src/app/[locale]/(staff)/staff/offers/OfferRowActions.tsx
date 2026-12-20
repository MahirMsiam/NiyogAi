'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { postJson } from '@/ui/post-json';

/** Approve (shown only to a different hr_admin) and withdraw with a reason. The service checks both again. */
export function OfferRowActions({
  offerId,
  version,
  code,
  canApprove,
  ownDraft,
}: {
  offerId: string;
  version: number;
  code: string;
  canApprove: boolean;
  ownDraft: boolean;
}) {
  const t = useTranslations('staff.offers');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function send(path: 'approve' | 'withdraw', body: unknown) {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const status = await postJson(`/api/v1/staff/offers/${offerId}/${path}`, body, key.current);
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(status === 403 ? t('errorForbidden') : status === 409 ? t('errorConflict') : t('errorGeneric'));
    setBusy(false);
  }

  return (
    <div className="grid min-w-56 gap-2">
      {canApprove ? (
        <Button size="sm" loading={busy} onClick={() => send('approve', { expectedVersion: version })}>
          {t('approve')}
          <span className="sr-only"> {code}</span>
        </Button>
      ) : null}
      {ownDraft ? <p className="text-body-sm text-muted-foreground">{t('ownDraft')}</p> : null}
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim().length < 10) return setError(t('reasonShort'));
          void send('withdraw', { reason: reason.trim() });
        }}
      >
        <Input
          id={`reason-${offerId}`}
          label={t('withdrawReason')}
          helper={t('withdrawHelp')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={2000}
        />
        <div>
          <Button type="submit" size="sm" variant="secondary" loading={busy}>
            {t('withdraw')}
            <span className="sr-only"> {code}</span>
          </Button>
        </div>
      </form>
      <p role="alert" className="text-body-sm font-medium text-danger">
        {error}
      </p>
    </div>
  );
}
