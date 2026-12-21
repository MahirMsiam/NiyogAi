import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import { ChatView, type ChatItem, type ChatState } from './ChatView';

const EVIL = '<img src=x onerror=alert(1)> <script>alert(1)</script> <a href="javascript:alert(1)">x</a>';

const render = (over: { items?: ChatItem[]; state?: ChatState; locale?: 'en' | 'bn' } = {}) => {
  const locale = over.locale ?? 'en';
  return renderToStaticMarkup(
    // eslint-disable-next-line react/no-children-prop -- createElement's typings need it in a .ts test
    createElement(NextIntlClientProvider, {
      locale,
      messages: (locale === 'en' ? en : bn) as typeof en,
      children: createElement(ChatView, {
        items: over.items ?? [],
        state: over.state ?? 'idle',
        hrEmail: 'hr@shapla.invalid',
        value: '',
        onChange: () => {},
        onSubmit: () => {},
      }),
    }),
  );
};

describe('ChatView', () => {
  it('shows the notice, the HR line, the live log and a labelled input with a 44px send button', () => {
    const html = render();
    expect(html).toContain(en.assistant.privacy);
    expect(html).toContain('Write to HR at hr@shapla.invalid.');
    expect(html).toContain('role="log"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain(`for="chat-input"`);
    expect(html).toContain('min-h-11');
    expect(html).toContain(en.assistant.empty);
  });

  it('shows the loading state as busy with a status text', () => {
    const html = render({ state: 'loading' });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(en.assistant.thinking);
  });

  it.each([
    ['error', en.assistant.error],
    ['rate_limited', en.assistant.rateLimited],
  ] as const)('shows the %s state as an alert', (state, text) => {
    const html = render({ state });
    expect(html).toContain('role="alert"');
    expect(html).toContain(text);
  });

  it('lists source titles as plain text, with no links', () => {
    const html = render({
      items: [{ role: 'assistant', text: 'Answer', sources: [{ id: 'c1', title: 'Leave policy' }] }],
    });
    expect(html).toContain('Leave policy');
    expect(html).toContain(en.assistant.sources);
    expect(html).not.toMatch(/<a /);
  });

  it('renders markup in a question, an answer and a source title as inert escaped text', () => {
    const html = render({
      items: [
        { role: 'user', text: EVIL },
        { role: 'assistant', text: EVIL, sources: [{ id: 'x', title: EVIL }] },
      ],
    });
    expect(html).not.toMatch(/<img|<script|<a /i);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;a href=&quot;javascript:alert(1)&quot;&gt;');
    expect(html).toContain('whitespace-pre-wrap');
  });

  it('renders in Bangla', () => {
    const html = render({ locale: 'bn' });
    expect(html).toContain(bn.assistant.title);
    expect(html).toContain('hr@shapla.invalid');
  });
});
