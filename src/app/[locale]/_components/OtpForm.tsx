'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';

type Step = 'email' | 'code';

async function post(path: string, body: object): Promise<number> {
  try {
    const res = await fetch(`/api/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  } catch {
    return 0;
  }
}

/** Email, then the 6-digit code (better-auth email-OTP endpoints). Used by candidate and staff sign-in. */
export function OtpForm({ next }: { next: string }) {
  const t = useTranslations('auth');
  const router = useRouter();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(t('errorEmail'));
    setBusy(true);
    const status = await post('email-otp/send-verification-otp', { email: email.trim(), type: 'sign-in' });
    setBusy(false);
    if (status === 200) setStep('code');
    else setError(status === 429 ? t('errorTooMany') : t('errorGeneric'));
  }

  async function verify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const otp = String(new FormData(e.currentTarget).get('otp') ?? '').trim();
    setBusy(true);
    const status = await post('sign-in/email-otp', { email: email.trim(), otp });
    if (status === 200) {
      router.replace(next);
      router.refresh();
      return;
    }
    setBusy(false);
    setError(status === 429 ? t('errorTooMany') : status === 0 ? t('errorGeneric') : t('errorInvalidCode'));
  }

  const alert = (
    <div role="alert" aria-live="assertive">
      {error ? <p className="font-medium text-danger">{error}</p> : null}
    </div>
  );

  return step === 'email' ? (
    <form onSubmit={sendCode} noValidate className="flex max-w-md flex-col gap-4">
      <Input
        id="email"
        type="email"
        autoComplete="email"
        label={t('emailLabel')}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={undefined}
      />
      {alert}
      <Button type="submit" loading={busy}>
        {busy ? t('sendingCode') : t('sendCode')}
      </Button>
    </form>
  ) : (
    <form onSubmit={verify} noValidate className="flex max-w-md flex-col gap-4">
      <p role="status">{t('codeSentTo', { email: email.trim() })}</p>
      <Input
        id="otp"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        pattern="\d{6}"
        label={t('codeLabel')}
      />
      {alert}
      <Button type="submit" loading={busy}>
        {busy ? t('verifying') : t('verify')}
      </Button>
      <Button type="button" variant="ghost" onClick={() => setStep('email')}>
        {t('useOtherEmail')}
      </Button>
    </form>
  );
}
