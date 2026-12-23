import { createElement, type ReactElement } from 'react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import Page from './page';

const ID = '7b0f3f0e-2a53-4a3c-9d0e-0c1a2b3c4d5e';
const user = { id: 'u', role: 'candidate' };
const get = vi.fn();
vi.mock('@/container', () => ({ getContainer: () => ({ assistant: { practice: { get } } }) }));
vi.mock('../../_session', () => ({ currentUser: async () => user }));
vi.mock('next-intl/server', () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: 'practice') =>
    createTranslator({ locale: 'en', messages: en, namespace }),
}));

const questions = ['One?', 'Two?', 'Three?'].map((text, i) => ({ id: `q${i}`, text }));
const html = async (query: Record<string, string | string[] | undefined>) => {
  const props = { params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve(query) };
  const page = (await Page(props)) as ReactElement;
  return renderToStaticMarkup(
    // eslint-disable-next-line react/no-children-prop -- the provider's types require `children`
    createElement(NextIntlClientProvider, {
      locale: 'en',
      timeZone: 'Asia/Dhaka',
      messages: en,
      children: page,
    }),
  );
};

it('a reload returns to the next question of an active session', async () => {
  get.mockResolvedValue({ ok: true, value: { id: ID, status: 'active', questions, answered: 1 } });
  const page = await html({ session: ID });
  expect(get).toHaveBeenCalledWith(user, ID);
  expect(page).toContain('Question 2 of 3');
  expect(page).toContain('Two?');
});

it('a finished session, or one the user does not own, shows the start screen', async () => {
  get.mockResolvedValueOnce({ ok: true, value: { id: ID, status: 'unavailable', questions, answered: 0 } });
  expect(await html({ session: ID })).toContain('Start practising');
  get.mockResolvedValueOnce({ ok: false, error: new Error('not_found') });
  expect(await html({ session: ID })).toContain('Start practising');
});

it('a malformed id never reaches the database', async () => {
  get.mockClear();
  for (const query of [{}, { session: 'x' }, { session: [ID, ID] }])
    expect(await html(query)).toContain('Start practising');
  expect(get).not.toHaveBeenCalled();
});
