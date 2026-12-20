'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { postJson } from '@/ui/post-json';

export function DraftOfferForm({ candidates }: { candidates: { value: string; label: string }[] }) {
  const t = useTranslations('staff.offers');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef<string>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    const salary = Number(get('salary'));
    if (!Number.isInteger(salary) || !get('applicationId'))
      return setMsg({ ok: false, text: t('errorValidation') });
    setBusy(true);
    key.current ??= crypto.randomUUID();
    const status = await postJson(
      '/api/v1/staff/offers',
      {
        applicationId: get('applicationId'),
        salary,
        joiningDate: get('joiningDate'),
        location: get('location'),
        reportingManagerName: get('reportingManagerName'),
        reportingManagerEmail: get('reportingManagerEmail'),
      },
      key.current,
    );
    setBusy(false);
    key.current = null;
    if (status >= 200 && status < 300) {
      setMsg({ ok: true, text: t('created') });
      form.reset();
      return router.refresh();
    }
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
      <Select
        id="applicationId"
        label={t('candidate')}
        placeholder={t('candidatePlaceholder')}
        options={candidates}
        required
      />
      <Input
        id="salary"
        type="number"
        min={1}
        step={1}
        label={t('salary')}
        helper={t('salaryHelp')}
        required
      />
      <Input id="joiningDate" type="date" label={t('joiningDate')} required />
      <Input id="location" label={t('location')} required maxLength={200} />
      <Input id="reportingManagerName" label={t('managerName')} required maxLength={200} />
      <Input id="reportingManagerEmail" type="email" label={t('managerEmail')} required maxLength={254} />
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
