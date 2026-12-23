import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { expect, it, vi } from 'vitest';
import bn from '../../../messages/bn.json';
import en from '../../../messages/en.json';
import { jobPageTitle, pageTitle } from './_title';

const getPublishedJobBySlug = vi.fn();
vi.mock('@/container', () => ({
  getContainer: () => ({ jobs: { getPublishedJobBySlug }, clock: { now: () => new Date() } }),
}));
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
  const key = /generateMetadata = pageTitle\('([\w.]+)'\)/.exec(source)?.[1];
  if (!key) return expect(source).toContain('generateMetadata = jobPageTitle(');
  for (const locale of ['bn', 'en'])
    expect((await pageTitle(key)({ params: Promise.resolve({ locale }) })).title).toMatch(/\S/);
});

it('a job page is titled by the job, and a closed job by the not-found heading alone', async () => {
  const props = { params: Promise.resolve({ locale: 'en', slug: 's' }) };
  getPublishedJobBySlug.mockResolvedValue({ titleEn: 'Driver', titleBn: 'চালক' });
  expect(await jobPageTitle()(props)).toEqual({ title: 'Driver' });
  expect(await jobPageTitle('apply.title')(props)).toEqual({ title: 'Apply: Driver' });
  getPublishedJobBySlug.mockResolvedValue(null);
  expect(await jobPageTitle('apply.title')(props)).toEqual({ title: 'This position is not open' });
});
