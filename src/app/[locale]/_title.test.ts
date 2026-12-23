import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { expect, it, vi } from 'vitest';
import bn from '../../../messages/bn.json';
import en from '../../../messages/en.json';
import { pageTitle } from './_title';

vi.mock('@/container', () => ({ getContainer: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: string }) =>
    createTranslator({
      locale,
      messages: locale === 'bn' ? bn : en,
      onError: (e) => {
        throw e;
      },
    }),
}));

// WCAG 2.4.2: without its own title a page is just "Niyog AI" in a tab list or a screen reader.
const root = join(process.cwd(), 'src/app');
const pages = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('page.tsx'));

it.each(pages)('%s has a title in both languages', async (file) => {
  const source = readFileSync(join(root, file), 'utf8');
  expect(source).toContain('generateMetadata');
  const key = /pageTitle\('([\w.]+)'\)/.exec(source)?.[1];
  if (!key) return; // the two job pages take the title from the job; career.spec.ts reads it
  for (const locale of ['bn', 'en'])
    expect((await pageTitle(key)({ params: Promise.resolve({ locale }) })).title).toMatch(/\S/);
});
