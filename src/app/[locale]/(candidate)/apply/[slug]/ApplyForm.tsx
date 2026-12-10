'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { FileUpload, cvProblem } from '@/ui/FileUpload';
import { FormErrorSummary } from '@/ui/FormErrorSummary';
import { Input } from '@/ui/Input';
import { sendWithProgress } from '@/ui/send-with-progress';
import { Select } from '@/ui/Select';

const CONSENT_VERSION = 'consent.v1';
const REQUIRED = [
  'fullName',
  'phone',
  'district',
  'university',
  'educationLevel',
  'subject',
  'passingYear',
  'experienceYears',
] as const;
const FIELDS = [...REQUIRED, 'dateOfBirth', 'gender', 'preferredLocale'] as const;

type Props = {
  slug: string;
  locale: 'bn' | 'en';
  districts: string[];
  educationLevels: string[];
  maxCvBytes: number;
  nextHref: string;
};

export function ApplyForm({ slug, locale, districts, educationLevels, maxCvBytes, nextHref }: Props) {
  const t = useTranslations('apply');
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const cv = useRef<File | null>(null);
  // One key per form instance: a double click or a retry after a dropped connection is the same application.
  const key = useRef<string>(null);

  const fieldLabel = (id: string) => t(id === 'consent' ? 'consentLegend' : id === 'cv' ? 'cvLabel' : id);
  const summary = Object.entries(errors).map(([id, message]) => ({ id, message }));

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const v = (k: string) => String(data.get(k) ?? '').trim();
    const found: Record<string, string> = {};
    for (const f of REQUIRED) if (!v(f)) found[f] = t('required', { field: fieldLabel(f) });
    if (!cv.current) found.cv = t('cvRequired');
    else {
      const p = cvProblem(cv.current, maxCvBytes);
      if (p) found.cv = t(p === 'type' ? 'cvTypeError' : 'cvSizeError');
    }
    if (data.get('consent') !== 'on') found.consent = t('consentRequired');
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length > 0 || !cv.current) return;

    const form: Record<string, unknown> = {
      educationLevel: v('educationLevel'),
      subject: v('subject'),
      passingYear: Number(v('passingYear')),
      experienceYears: Number(v('experienceYears')),
      district: v('district'),
      university: v('university'),
      phone: v('phone'),
      fullName: v('fullName'),
      preferredLocale: v('preferredLocale') || locale,
      consentVersion: CONSENT_VERSION,
    };
    if (v('dateOfBirth')) form.dateOfBirth = v('dateOfBirth');
    if (v('gender')) form.gender = v('gender');
    const body = new FormData();
    body.set('jobSlug', slug);
    body.set('form', JSON.stringify(form));
    body.set('cv', cv.current);
    key.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      setProgress(0);
      const res = await sendWithProgress('POST', '/api/v1/applications', body, {
        headers: { 'idempotency-key': key.current },
        onProgress: setProgress,
      });
      if (res.ok) return router.push(nextHref);
      const problem = res.json as { errors?: { path: string; message: string }[] };
      const server: Record<string, string> = {};
      for (const { path } of problem.errors ?? []) {
        const id = path === 'cv' ? 'cv' : (FIELDS as readonly string[]).includes(path) ? path : '';
        if (id) server[id] = t('invalidField', { field: fieldLabel(id) });
      }
      setErrors(server);
      setFormError(
        res.status === 401
          ? t('errorSession')
          : res.status === 429
            ? t('errorRateLimited')
            : t('errorGeneric'),
      );
    } catch {
      setFormError(t('errorGeneric'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const opts = (xs: string[], label?: (x: string) => string) =>
    xs.map((x) => ({ value: x, label: label ? label(x) : x }));

  return (
    <form onSubmit={submit} noValidate className="flex max-w-2xl flex-col gap-6">
      <FormErrorSummary title={t('summaryTitle')} errors={summary} />
      <fieldset className="grid gap-4">
        <legend className="mb-2 text-h2 font-semibold">{t('personal')}</legend>
        <Input id="fullName" label={t('fullName')} autoComplete="name" error={errors.fullName} />
        <Input
          id="phone"
          type="tel"
          autoComplete="tel"
          label={t('phone')}
          helper={t('phoneHint')}
          error={errors.phone}
        />
        <Select
          id="district"
          label={t('district')}
          placeholder={t('districtPlaceholder')}
          options={opts(districts)}
          error={errors.district}
        />
        <Input id="dateOfBirth" type="date" label={t('dateOfBirth')} error={errors.dateOfBirth} />
        <Select
          id="gender"
          label={t('gender')}
          placeholder={t('genderPlaceholder')}
          options={opts(['female', 'male', 'other', 'prefer_not'], (g) => t(`genderOptions.${g}`))}
        />
        <Select
          id="preferredLocale"
          label={t('preferredLocale')}
          defaultValue={locale}
          options={[
            { value: 'bn', label: 'বাংলা' },
            { value: 'en', label: 'English' },
          ]}
        />
      </fieldset>
      <fieldset className="grid gap-4">
        <legend className="mb-2 text-h2 font-semibold">{t('education')}</legend>
        <Select
          id="educationLevel"
          label={t('educationLevel')}
          placeholder={t('educationPlaceholder')}
          options={opts(educationLevels, (x) => t(`educationOptions.${x}`))}
          error={errors.educationLevel}
        />
        <Input id="subject" label={t('subject')} error={errors.subject} />
        <Input id="university" label={t('university')} error={errors.university} />
        <Input
          id="passingYear"
          type="number"
          inputMode="numeric"
          min={1980}
          label={t('passingYear')}
          error={errors.passingYear}
        />
        <Input
          id="experienceYears"
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          label={t('experienceYears')}
          error={errors.experienceYears}
        />
      </fieldset>
      <fieldset className="grid gap-4">
        <legend className="mb-2 text-h2 font-semibold">{t('cvSection')}</legend>
        <FileUpload
          id="cv"
          label={t('cvLabel')}
          helper={t('cvHint')}
          error={errors.cv}
          maxBytes={maxCvBytes}
          progress={progress}
          labels={{
            selected: (name, kb) => t('cvSelected', { name, size: kb }),
            remove: t('cvRemove'),
            drop: t('cvDrop'),
            progress: t('cvProgress'),
          }}
          onChange={(f) => (cv.current = f)}
        />
      </fieldset>
      <fieldset>
        <legend className="sr-only">{t('consentLegend')}</legend>
        <div className="flex items-start gap-3">
          <input
            id="consent"
            name="consent"
            type="checkbox"
            className="mt-1 size-6 shrink-0"
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? 'consent-err' : undefined}
          />
          <label htmlFor="consent">{t('consent.v1')}</label>
        </div>
        {errors.consent ? (
          <p id="consent-err" className="mt-1 text-body-sm font-medium text-danger">
            {errors.consent}
          </p>
        ) : null}
      </fieldset>
      <div role="alert">{formError ? <p className="font-medium text-danger">{formError}</p> : null}</div>
      <div className="sticky bottom-0 -mx-4 bg-background px-4 py-3 sm:static sm:m-0 sm:p-0">
        <Button type="submit" loading={busy}>
          {busy ? t('submitting') : t('submit')}
        </Button>
      </div>
    </form>
  );
}
