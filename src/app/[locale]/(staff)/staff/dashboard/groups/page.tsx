import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getContainer } from '@/container';
import { DIMENSIONS } from '@/modules/trust';
import type { Locale } from '@/shared/kernel';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { staffUser } from '../../_guard';
import { StaffTabs } from '../../_tabs';
import { GroupForms } from './GroupForms';
import { pageTitle } from '../../../../_title';

export const generateMetadata = pageTitle('staff.groups.title');

export default async function GroupsPage({ params }: PageProps<'/[locale]/staff/dashboard/groups'>) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const user = await staffUser(locale);
  const [t, result] = await Promise.all([getTranslations('staff.groups'), getContainer().groups.list(user)]);
  if (!result.ok) return <p role="alert">{t('forbidden')}</p>;
  const { districts, universities, unmapped } = result.value;
  const divisions = DIMENSIONS.division.map((d) => ({ value: d, label: t(`division.${d}`) }));
  const types = DIMENSIONS.university_type.map((v) => ({ value: v, label: t(`type.${v}`) }));
  const label = (options: { value: string; label: string }[], value: string) =>
    options.find((o) => o.value === value)?.label ?? value;
  return (
    <>
      <StaffTabs locale={locale} current="dashboard" />
      <Link
        href={`/${locale}/staff/dashboard`}
        className="inline-flex min-h-11 items-center text-body-sm text-primary underline"
      >
        ← {t('back')}
      </Link>
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">{t('intro')}</p>
      <p className="mb-6 mt-2 max-w-prose font-medium">{t('effect')}</p>

      <GroupForms districts={districts.map((d) => d.district)} divisions={divisions} types={types} />

      <h2 className="mb-2 mt-8 text-h2 font-semibold">{t('unmappedTitle')}</h2>
      <p className="mb-2 max-w-prose text-muted-foreground">{t('unmappedHelp')}</p>
      {unmapped.length === 0 ? (
        <EmptyState message={t('unmappedEmpty')} />
      ) : (
        <ul className="list-disc ps-5 [overflow-wrap:anywhere]">
          {unmapped.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}

      <h2 className="mb-2 mt-8 text-h2 font-semibold">{t('universitiesTitle')}</h2>
      <DataTable
        caption={t('universitiesTitle')}
        rows={universities}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'name',
            header: t('universityName'),
            cell: (r) => <div className="max-w-48 [overflow-wrap:anywhere] sm:max-w-md">{r.name}</div>,
          },
          { key: 'type', header: t('universityType'), cell: (r) => label(types, r.type) },
        ]}
      />

      <h2 className="mb-2 mt-8 text-h2 font-semibold">{t('districtsTitle')}</h2>
      <DataTable
        caption={t('districtsTitle')}
        rows={districts}
        rowKey={(r) => r.district}
        columns={[
          { key: 'district', header: t('district'), cell: (r) => r.district },
          { key: 'division', header: t('divisionLabel'), cell: (r) => label(divisions, r.division) },
        ]}
      />
    </>
  );
}
