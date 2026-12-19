'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { postJson } from '@/ui/post-json';

export type SlotOption = { id: string; when: string; where: string };

/** Picks one free slot, then books it (first time) or moves the booking (the one reschedule). */
export function BookingPicker({
  applicationId,
  bookingId,
  slots,
}: {
  applicationId: string;
  /** Present when moving an existing booking. */
  bookingId?: string;
  slots: SlotOption[];
}) {
  const t = useTranslations('viva');
  const router = useRouter();
  const [slotId, setSlotId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!slotId) return setMessage(t('pickSlot'));
    setBusy(true);
    setMessage('');
    key.current ??= crypto.randomUUID();
    const status = bookingId
      ? await postJson(`/api/v1/bookings/${bookingId}/reschedule`, { slotId }, key.current)
      : await postJson('/api/v1/bookings', { applicationId, slotId }, key.current);
    if (status >= 200 && status < 300) return router.refresh();
    key.current = null;
    setMessage(status === 409 ? t('errorTaken') : t('errorGeneric'));
    setBusy(false);
    if (status === 409) router.refresh();
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-medium">{t('slotsLegend')}</legend>
        {slots.map((s) => (
          <label key={s.id} className="flex min-h-11 items-center gap-3 rounded-md border border-border px-3">
            <input
              type="radio"
              name="slot"
              value={s.id}
              checked={slotId === s.id}
              onChange={() => setSlotId(s.id)}
            />
            <span>
              {s.when}
              <span className="block text-body-sm text-muted-foreground">{s.where}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <Button type="submit" loading={busy}>
          {bookingId ? t('reschedule') : t('book')}
        </Button>
      </div>
      <p role="alert" className="font-medium text-danger">
        {message}
      </p>
    </form>
  );
}
