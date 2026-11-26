import Link from 'next/link';
import type { Locale } from '@/shared/kernel';

const NAMES: Record<Locale, string> = { bn: 'বাংলা', en: 'English' };

/** Links to the same path in the other language. `path` is the path without the locale prefix. */
export function LanguageToggle({ current, path, label }: { current: Locale; path: string; label: string }) {
  const other: Locale = current === 'bn' ? 'en' : 'bn';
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
