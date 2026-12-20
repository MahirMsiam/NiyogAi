import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import { KnowledgeManager } from './KnowledgeManager';
import { KnowledgePreview } from './KnowledgePreview';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

const EVIL_TITLE = '<img src=x onerror=alert(1)>Leave';
const EVIL_BODY = '<script>alert(1)</script> <a href="javascript:alert(1)">click</a>\nline two';

describe('knowledge text is inert', () => {
  it('shows a title and body with markup and javascript: links as escaped text', () => {
    const html = renderToStaticMarkup(
      createElement(KnowledgePreview, { title: EVIL_TITLE, body: EVIL_BODY }),
    );
    expect(html).not.toMatch(/<img|<script|<a /i);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;Leave');
    expect(html).toContain('&lt;a href=&quot;javascript:alert(1)&quot;&gt;');
    expect(html).toContain('whitespace-pre-wrap');
  });
  it('shows a stored document title in the list as escaped text', () => {
    const doc = {
      id: 'd1',
      title: EVIL_TITLE,
      lang: 'en' as const,
      body: EVIL_BODY,
      level: 1,
      status: 'published' as const,
      version: 1,
      updatedAt: new Date('2026-12-21T00:00:00Z'),
      publishedAt: null,
    };
    const html = renderToStaticMarkup(
      // eslint-disable-next-line react/no-children-prop -- createElement's typings need it in a .ts test
      createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: en,
        children: createElement(KnowledgeManager, { docs: [doc] }),
      }),
    );
    expect(html).not.toMatch(/<img|<script/i);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;Leave');
    expect(html).toContain(en.staff.knowledge.unpublish);
  });
});
