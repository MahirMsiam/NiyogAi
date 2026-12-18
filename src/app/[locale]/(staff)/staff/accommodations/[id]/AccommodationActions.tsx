'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Input } from '@/ui/Input';
import { Toast } from '@/ui/Toast';

export function AccommodationActions({ id, code }: { id: string; code: string }) {
  const t = useTranslations('staff.accommodations');
  const tr = useTranslations('staff.review');
  const tu = useTranslations('ui');
  const [approve, setApprove] = useState<boolean | null>(null);
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const key = useRef<string>(null);

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (approve === null) return;
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10) return setReasonError(tr('reasonShort'));
    setReasonError('');
    key.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/staff/accommodations/${id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ approve, reason }),
      });
      setApprove(null);
      if (res.ok) {
        setToast({ kind: 'success', message: t('saved') });
        setDone(true);
      } else {
        const message =
          res.status === 409
            ? tr('errorConflict')
            : res.status === 403
              ? tr('errorForbidden')
              : tr('errorGeneric');
        setToast({ kind: 'error', message });
      }
    } catch {
      setApprove(null);
      setToast({ kind: 'error', message: tr('errorGeneric') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {done ? null : (
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setApprove(true)}>{t('approve')}</Button>
          <Button variant="secondary" onClick={() => setApprove(false)}>
            {t('reject')}
          </Button>
        </div>
      )}
      <Dialog
        open={approve !== null}
        onClose={() => setApprove(null)}
        title={approve === false ? t('dialogReject', { code }) : t('dialogApprove', { code })}
      >
        <form onSubmit={confirm} noValidate className="mt-4 flex flex-col gap-4">
          <Input
            id="reason"
            label={tr('reason')}
            helper={tr('reasonHelp')}
            error={reasonError || undefined}
            required
          />
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setApprove(null)}>
              {tr('cancel')}
            </Button>
            <Button type="submit" variant={approve === false ? 'destructive' : 'primary'} loading={busy}>
              {tr('confirm', { outcome: approve === false ? t('reject') : t('approve') })}
            </Button>
          </div>
        </form>
      </Dialog>
      {toast ? (
        <Toast
          kind={toast.kind}
          message={toast.message}
          dismissLabel={tu('dismiss')}
          onDismiss={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
