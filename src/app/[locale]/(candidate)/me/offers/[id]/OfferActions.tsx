'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Input } from '@/ui/Input';
import { postJson } from '@/ui/post-json';

/** Save or print, accept by typing the name, decline after a confirmation. The server decides every outcome. */
export function OfferActions({ offerId }: { offerId: string }) {
  const t = useTranslations('offers');
  const router = useRouter();
  const [name, setName] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  async function send(path: 'accept' | 'decline', body: unknown) {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const status = await postJson(`/api/v1/offers/${offerId}/${path}`, body, key.current);
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setError(status === 400 ? t('errorName') : status === 409 ? t('errorGone') : t('errorGeneric'));
    setBusy(false);
    if (status === 409) router.refresh();
  }

  return (
    <div className="grid gap-4">
      <div>
        <Button variant="secondary" onClick={() => window.print()}>
          {t('print')}
        </Button>
      </div>
      <Card as="section">
        <h2 className="text-h3 font-semibold">{t('acceptTitle')}</h2>
        <p className="mt-2 max-w-prose text-muted-foreground">{t('withdrawsWarning')}</p>
        <form
          className="mt-4 grid max-w-xl gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send('accept', { fullName: name.trim() });
          }}
        >
          <Input
            id="fullName"
            label={t('nameLabel')}
            helper={t('acceptHelp')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            maxLength={200}
          />
          <div>
            <Button type="submit" loading={busy} disabled={!name.trim()}>
              {t('accept')}
            </Button>
          </div>
        </form>
      </Card>
      <Card as="section">
        <h2 className="text-h3 font-semibold">{t('declineTitle')}</h2>
        <p className="mt-2 max-w-prose text-muted-foreground">{t('declineNote')}</p>
        <div className="mt-4">
          {confirming ? (
            <div role="group" aria-label={t('declineConfirm')} className="grid gap-3">
              <p className="font-medium">{t('declineConfirm')}</p>
              <div className="flex flex-wrap gap-3">
                <Button variant="destructive" loading={busy} onClick={() => send('decline', {})}>
                  {t('declineYes')}
                </Button>
                <Button variant="secondary" onClick={() => setConfirming(false)}>
                  {t('declineCancel')}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="destructive" onClick={() => setConfirming(true)}>
              {t('decline')}
            </Button>
          )}
        </div>
      </Card>
      <p role="alert" className="font-medium text-danger">
        {error}
      </p>
    </div>
  );
}
