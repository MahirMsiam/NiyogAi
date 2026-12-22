'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/ui/Button';
import { FormErrorSummary } from '@/ui/FormErrorSummary';
import { Input } from '@/ui/Input';
import { postJson } from '@/ui/post-json';
import { Select } from '@/ui/Select';

type Option = { value: string; label: string };
type Kind = 'district' | 'university';

export function GroupForms({
  districts,
  divisions,
  types,
}: {
  districts: string[];
  divisions: Option[];
  types: Option[];
}) {
  const t = useTranslations('staff.groups');
  const router = useRouter();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [saved, setSaved] = useState<Kind | null>(null);
  const [errors, setErrors] = useState<{ id: string; message: string }[]>([]);

  async function submit(kind: Kind, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(
      [...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v).trim()]),
    );
    setSaved(null);
    const missing = Object.keys(body).filter((k) => !body[k]);
    if (missing.length > 0) return setErrors(missing.map((k) => ({ id: k, message: t(`missing.${k}`) })));
    setErrors([]);
    setBusy(kind);
    const status = await postJson('/api/v1/staff/fairness-groups', { kind, ...body }, crypto.randomUUID());
    setBusy(null);
    if (status === 200) {
      setSaved(kind);
      return router.refresh();
    }
    const id = kind === 'district' ? 'district' : 'name';
    const key = status === 400 ? 'invalid' : status === 403 ? 'forbidden' : 'generic';
    setErrors([{ id, message: t(`error.${key}`) }]);
  }

  const errorOf = (id: string) => errors.find((e) => e.id === id)?.message;
  const status = (kind: Kind) => (
    <p role="status" className="font-medium">
      {saved === kind ? t('saved') : ''}
    </p>
  );

  return (
    <div className="flex flex-col gap-6">
      <FormErrorSummary title={t('error.title')} errors={errors} />
      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <form onSubmit={(e) => submit('district', e)} noValidate className="flex min-w-0 flex-col gap-3">
          <h2 className="text-h2 font-semibold">{t('districtForm')}</h2>
          <Select
            id="district"
            error={errorOf('district')}
            label={t('district')}
            placeholder={t('choose')}
            options={districts.map((d) => ({ value: d, label: d }))}
          />
          <Select
            id="division"
            error={errorOf('division')}
            label={t('divisionLabel')}
            placeholder={t('choose')}
            options={divisions}
          />
          <Button type="submit" loading={busy === 'district'}>
            {t('saveDistrict')}
          </Button>
          {status('district')}
        </form>
        <form onSubmit={(e) => submit('university', e)} noValidate className="flex min-w-0 flex-col gap-3">
          <h2 className="text-h2 font-semibold">{t('universityForm')}</h2>
          <Input
            id="name"
            error={errorOf('name')}
            label={t('universityName')}
            maxLength={150}
            autoComplete="off"
          />
          <Select
            id="type"
            error={errorOf('type')}
            label={t('universityType')}
            placeholder={t('choose')}
            options={types}
          />
          <Button type="submit" loading={busy === 'university'}>
            {t('saveUniversity')}
          </Button>
          {status('university')}
        </form>
      </div>
    </div>
  );
}
