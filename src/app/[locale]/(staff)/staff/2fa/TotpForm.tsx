'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { startEnrolment, verifyCode } from './actions';

export function TotpForm({ enrolled, next }: { enrolled: boolean; next: string }) {
  const t = useTranslations('staff.twofa');
  const router = useRouter();
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex max-w-md flex-col gap-4">
      {!enrolled && !qr ? (
        <>
          <p>{t('enrolIntro')}</p>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const r = await startEnrolment();
              setBusy(false);
              if ('qr' in r) setQr(r.qr);
              else setError(t('enrolError'));
            }}
          >
            {t('enrolStart')}
          </Button>
        </>
      ) : null}
      {qr ? (
        <>
          <p>{t('scan')}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing to optimise */}
          <img
            src={qr}
            alt={t('qrAlt')}
            width={240}
            height={240}
            className="rounded-md border border-border"
          />
        </>
      ) : null}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
          setBusy(true);
          setError('');
          const r = await verifyCode(code);
          if (r.ok) {
            router.replace(next);
            router.refresh();
            return;
          }
          setBusy(false);
          setError(t('error'));
        }}
      >
        <p>{t('verifyIntro')}</p>
        <Input
          id="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          label={t('codeLabel')}
        />
        <Button type="submit" loading={busy}>
          {busy ? t('verifying') : t('verify')}
        </Button>
      </form>
      <div role="alert">{error ? <p className="font-medium text-danger">{error}</p> : null}</div>
    </div>
  );
}
