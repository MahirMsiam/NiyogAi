import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

const TABS = [
  'dashboard',
  'queue',
  'assessment',
  'accommodations',
  'viva',
  'offers',
  'viva-feedback',
  'documents',
  'check-ins',
  'knowledge',
] as const;

/** Links between the staff review lists. */
export async function StaffTabs({ locale, current }: { locale: string; current: (typeof TABS)[number] }) {
  const t = await getTranslations('staff.tabs');
  return (
    <nav aria-label={t('label')} className="mb-6 flex flex-wrap gap-2">
      {TABS.map((tab) => (
        <Link
          key={tab}
          href={`/${locale}/staff/${tab}`}
          aria-current={tab === current ? 'page' : undefined}
          className={`inline-flex min-h-11 items-center rounded-md border px-4 ${
            tab === current ? 'border-primary bg-primary-soft font-medium text-primary' : 'border-border'
          }`}
        >
          {t(tab)}
        </Link>
      ))}
    </nav>
  );
}
