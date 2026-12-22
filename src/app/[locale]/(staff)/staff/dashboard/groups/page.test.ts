import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import Page from './page';

const list = vi.fn();
vi.mock('@/container', () => ({ getContainer: () => ({ groups: { list } }) }));
vi.mock('next-intl/server', () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: 'staff.groups') =>
    createTranslator({ locale: 'en', messages: en, namespace }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('../../_guard', () => ({ staffUser: async () => ({ id: 'u', role: 'hr_admin' }) }));
vi.mock('../../_tabs', () => ({ StaffTabs: () => null }));

const render = async () =>
  renderToStaticMarkup(
    // eslint-disable-next-line react/no-children-prop -- createElement's typings need it in a .ts test
    createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: en,
      children: await Page({
        params: Promise.resolve({ locale: 'en' }),
        searchParams: Promise.resolve({}),
      }),
    }),
  );

describe('fairness mapping page', () => {
  it('renders typed university names as text, mapped or not', async () => {
    const name = '<img src=x onerror=alert(1)>';
    list.mockResolvedValue({
      ok: true,
      value: {
        districts: [{ district: 'Dhaka', division: 'Dhaka' }],
        universities: [{ id: '1', name: `mapped ${name}`, type: 'public' }],
        unmapped: [`unmapped ${name}`],
      },
    });
    const html = await render();
    expect(html).not.toContain('<img');
    expect(html).toContain('>mapped &lt;img');
    expect(html).toContain('>unmapped &lt;img');
    expect(html).toContain(en.staff.groups.effect);
  });

  it('says forbidden when the service refuses', async () => {
    list.mockResolvedValue({ ok: false, error: { code: 'forbidden' } });
    expect(await render()).toContain(en.staff.groups.forbidden);
  });
});
