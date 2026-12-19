'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Toast } from '@/ui/Toast';

export function AuditActions({ sampleId, canReinstate }: { sampleId: string; canReinstate: boolean }) {
  const t = useTranslations('staff.audit');
  const tu = useTranslations('ui');
  const [agree, setAgree] = useState(true);
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const reason = String(f.get('reason') ?? '').trim();
    if (!agree && reason.length < 10) return setReasonError(t('reasonShort'));
    setReasonError('');
    key.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/staff/audit-samples/${sampleId}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: JSON.stringify({ agree, reason, reinstate: !agree && f.get('reinstate') === 'on' }),
      });
      if (res.ok) {
        setDone(true);
        setToast({ kind: 'success', message: t('saved') });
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
      setToast({ kind: 'error', message: t('errorGeneric') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {done ? null : (
        <form
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-4 rounded-md border border-border p-5"
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{t('agree')}</legend>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="agree" checked={agree} onChange={() => setAgree(true)} />
              {t('agree')}
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="agree" checked={!agree} onChange={() => setAgree(false)} />
              {t('disagree')}
            </label>
          </fieldset>
          <Input id="reason" label={t('reason')} helper={t('reasonHelp')} error={reasonError || undefined} />
          {!agree && canReinstate ? (
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" name="reinstate" />
              {t('reinstate')}
            </label>
          ) : null}
          <Button type="submit" loading={busy}>
            {t('submit')}
          </Button>
        </form>
      )}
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
