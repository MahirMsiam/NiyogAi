'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Locale } from '@/shared/kernel';

const NAMES: Record<Locale, string> = { bn: 'বাংলা', en: 'English' };

/** Links to the same page in the other language. */
export function LanguageToggle({ current, label }: { current: Locale; label: string }) {
  const other: Locale = current === 'bn' ? 'en' : 'bn';
  const path = usePathname().replace(/^\/(bn|en)(?=\/|$)/, '');
  return (
    <nav aria-label={label}>
      <Link
        href={`/${other}${path}`}
        hrefLang={other}
        lang={other}
        className="rounded-sm px-2 py-1 text-primary underline-offset-4 hover:underline"
      >
        {NAMES[other]}
      </Link>
    </nav>
  );
}
