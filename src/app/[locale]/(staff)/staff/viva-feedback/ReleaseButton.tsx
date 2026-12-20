'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { postJson } from '@/ui/post-json';

/** One Idempotency-Key per mount; a failed attempt gets a fresh one. The server checks the HR role again. */
export function ReleaseButton({ applicationId, code }: { applicationId: string; code: string }) {
  const t = useTranslations('staff.vivaFeedback');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function release() {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const status = await postJson(`/api/v1/staff/viva-feedback/${applicationId}/release`, {}, key.current);
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(t('error'));
    setBusy(false);
  }

  return (
    <>
      <Button variant="secondary" loading={busy} onClick={release} aria-label={t('releaseFor', { code })}>
        {t('release')}
      </Button>
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
    </>
  );
}
