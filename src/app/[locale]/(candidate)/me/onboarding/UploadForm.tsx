'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Field, Input, controlClass } from '@/ui/Input';
import { sendWithProgress } from '@/ui/send-with-progress';

/** One upload slot. The server checks the number, the file signature and the size again. */
export function UploadForm({
  type,
  slot,
  replacing,
  maxBytes,
}: {
  type: 'nid' | 'certificate';
  slot: number;
  replacing: boolean;
  maxBytes: number;
}) {
  const t = useTranslations('documents');
  const router = useRouter();
  const id = `${type}-${slot}`;
  const file = useRef<File | null>(null);
  const key = useRef<string>(null);
  const [nid, setNid] = useState('');
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setDone(false);
    if (!file.current || file.current.size === 0 || file.current.size > maxBytes)
      return setError(t('errorFile'));
    const body = new FormData();
    body.set('type', type);
    body.set('slot', String(slot));
    if (type === 'nid') body.set('nidNumber', nid.trim());
    else {
      body.set('title', title.trim());
      body.set('year', year.trim());
    }
    body.set('file', file.current);
    setBusy(true);
    key.current ??= crypto.randomUUID();
    try {
      const res = await sendWithProgress('POST', '/api/v1/me/documents', body, {
        headers: { 'idempotency-key': key.current },
      });
      if (res.ok) {
        key.current = null;
        setDone(true);
        router.refresh();
        return;
      }
      key.current = null;
      const reason = (res.json as { details?: { reason?: string } }).details?.reason;
      setError(
        res.status === 401
          ? t('errorSession')
          : res.status === 429
            ? t('errorRateLimited')
            : reason === 'bad_nid'
              ? t('errorNid')
              : reason === 'bad_claim'
                ? t('errorClaim')
                : res.status === 400
                  ? t('errorFile')
                  : t('errorGeneric'),
      );
    } catch {
      setError(t('errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-4 grid max-w-xl gap-4" onSubmit={submit} noValidate>
      {type === 'nid' ? (
        <Input
          id={`${id}-number`}
          label={t('nidNumber')}
          helper={t('nidHelp')}
          value={nid}
          onChange={(e) => setNid(e.target.value)}
          inputMode="numeric"
          autoComplete="off"
          maxLength={17}
        />
      ) : (
        <>
          <Input
            id={`${id}-title`}
            label={t('certName')}
            helper={slot === 1 ? t('certHelp') : undefined}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoComplete="off"
            maxLength={200}
          />
          <Input
            id={`${id}-year`}
            label={t('certYear')}
            value={year}
            onChange={(e) => setYear(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
          />
        </>
      )}
      <Field id={`${id}-file`} label={t('fileLabel')} helper={t('fileHelp')}>
        <input
          id={`${id}-file`}
          name="file"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          className={controlClass}
          onChange={(e) => {
            file.current = e.target.files?.[0] ?? null;
          }}
        />
      </Field>
      <div>
        <Button type="submit" loading={busy}>
          {busy ? t('uploading') : replacing ? t('replace') : t('upload')}
        </Button>
      </div>
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
      <p role="status" className="font-medium text-success">
        {done ? t('success') : ''}
      </p>
    </form>
  );
}
