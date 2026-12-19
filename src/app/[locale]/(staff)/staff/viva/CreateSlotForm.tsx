'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { postJson } from '@/ui/post-json';

// The form takes Dhaka wall-clock time (UTC+6, no daylight saving) and sends an absolute instant.
const dhaka = (v: string) => new Date(`${v}+06:00`).toISOString();

export function CreateSlotForm({ jobPostingId }: { jobPostingId: string }) {
  const t = useTranslations('staff.viva');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    let startsAt: string;
    let endsAt: string;
    try {
      startsAt = dhaka(get('startsAt'));
      endsAt = dhaka(get('endsAt'));
    } catch {
      return setMsg({ ok: false, text: t('errorValidation') });
    }
    setBusy(true);
    key.current ??= crypto.randomUUID();
    const status = await postJson(
      '/api/v1/staff/viva/slots',
      {
        jobPostingId: get('jobPostingId'),
        startsAt,
        endsAt,
        location: get('location'),
        room: get('room'),
        panelUserIds: get('panelUserIds')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        chairUserId: get('chairUserId'),
      },
      key.current,
    );
    setBusy(false);
    if (status >= 200 && status < 300) {
      key.current = null;
      setMsg({ ok: true, text: t('created') });
      return router.refresh();
    }
    key.current = null;
    setMsg({
      ok: false,
      text:
        status === 400
          ? t('errorValidation')
          : status === 409
            ? t('errorConflict')
            : status === 403
              ? t('errorForbidden')
              : t('errorGeneric'),
    });
  }

  return (
    <form onSubmit={submit} className="grid max-w-xl gap-4">
      <Input id="jobPostingId" label={t('jobFilter')} defaultValue={jobPostingId} required />
      <Input id="startsAt" type="datetime-local" label={t('startsAt')} required />
      <Input id="endsAt" type="datetime-local" label={t('endsAt')} required />
      <Input id="location" label={t('locationLabel')} required maxLength={200} />
      <Input id="room" label={t('roomLabel')} required maxLength={200} />
      <Input id="panelUserIds" label={t('panelIds')} helper={t('panelHelp')} required />
      <Input id="chairUserId" label={t('chairId')} helper={t('chairHelp')} required />
      <div>
        <Button type="submit" loading={busy}>
          {t('create')}
        </Button>
      </div>
      <p
        role={msg?.ok === false ? 'alert' : 'status'}
        className={msg?.ok === false ? 'font-medium text-danger' : ''}
      >
        {msg?.text}
      </p>
    </form>
  );
}
