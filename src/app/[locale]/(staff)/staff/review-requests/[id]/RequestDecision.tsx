'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Input } from '@/ui/Input';
import { Toast } from '@/ui/Toast';

type Outcome = 'uphold' | 'overturn';

export function RequestDecision({ requestId, code }: { requestId: string; code: string }) {
  const t = useTranslations('staff.requests');
  const tu = useTranslations('ui');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [done, setDone] = useState(false);
  const key = useRef<string>(null);

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!outcome) return;
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10) return setReasonError(t('reasonShort'));
    setReasonError('');
    key.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/staff/review-requests/${requestId}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ outcome, reason }),
      });
      setOutcome(null);
      if (res.ok) {
        setToast({ kind: 'success', message: t('saved') });
        setDone(true);
      } else {
        setToast({
          kind: 'error',
          message:
            res.status === 409 ? t('errorConflict') : res.status === 403 ? t('forbidden') : t('errorGeneric'),
        });
      }
    } catch {
      setOutcome(null);
      setToast({ kind: 'error', message: t('errorGeneric') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {done ? null : (
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setOutcome('overturn')}>{t('overturn')}</Button>
          <Button variant="secondary" onClick={() => setOutcome('uphold')}>
            {t('uphold')}
          </Button>
        </div>
      )}
      <Dialog
        open={outcome !== null}
        onClose={() => setOutcome(null)}
        title={t(outcome === 'uphold' ? 'dialogUphold' : 'dialogOverturn', { code })}
      >
        <form onSubmit={confirm} noValidate className="mt-4 flex flex-col gap-4">
          <Input
            id="reason"
            label={t('reason')}
            helper={t('reasonHelp')}
            error={reasonError || undefined}
            required
          />
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setOutcome(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" loading={busy}>
              {t('confirm')}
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
