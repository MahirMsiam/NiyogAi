'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/ui/Button';

/** Starts (or resumes) a stage on the server, then opens it. The server owns the timer. */
export function StartStage({
  applicationId,
  stage,
  resume,
  href,
}: {
  applicationId: string;
  stage: 1 | 2 | 3;
  resume: boolean;
  href: string;
}) {
  const t = useTranslations('assessment');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/v1/applications/${applicationId}/assessment/stages/${stage}/start`, {
        method: 'POST',
      });
      if (res.ok) return router.push(href);
      setError(res.status === 409 ? t('startClosed') : t('startError'));
    } catch {
      setError(t('startError'));
    }
    setBusy(false);
  }

  return (
    <div className="grid gap-2">
      <div>
        <Button onClick={go} loading={busy}>
          {resume ? t('continue') : t('start')}
        </Button>
      </div>
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
    </div>
  );
}
