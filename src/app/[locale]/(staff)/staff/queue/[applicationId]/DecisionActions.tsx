'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Input } from '@/ui/Input';
import { Toast } from '@/ui/Toast';

type Outcome = 'advance' | 'decline';

export function DecisionActions({
  applicationId,
  code,
  version,
}: {
  applicationId: string;
  code: string;
  version: number;
}) {
  const t = useTranslations('staff.review');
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
      const res = await fetch(`/api/v1/staff/applications/${applicationId}/decisions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ outcome, reason, expectedVersion: version }),
      });
      setOutcome(null);
      if (res.ok) {
        setToast({ kind: 'success', message: t('saved') });
        setDone(true);
      } else {
        setToast({
          kind: 'error',
          message:
            res.status === 409
              ? t('errorConflict')
              : res.status === 403
                ? t('errorForbidden')
                : t('errorGeneric'),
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
          <Button onClick={() => setOutcome('advance')}>{t('advance')}</Button>
          <Button variant="secondary" onClick={() => setOutcome('decline')}>
            {t('decline')}
          </Button>
        </div>
      )}
      <Dialog
        open={outcome !== null}
        onClose={() => setOutcome(null)}
        title={outcome === 'decline' ? t('dialogDecline', { code }) : t('dialogAdvance', { code })}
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
            <Button type="submit" variant={outcome === 'decline' ? 'destructive' : 'primary'} loading={busy}>
              {t('confirm', { outcome: t(outcome ?? 'advance') })}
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
