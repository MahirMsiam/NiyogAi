import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GroupLine } from '@/modules/trust';
import { FairnessChart } from './FairnessChart';

const line = (state: GroupLine['state'], extra: Partial<GroupLine> = {}): GroupLine => ({
  group: 'g',
  state,
  size: null,
  ratePct: null,
  ratio: null,
  ...extra,
});
const render = (l: GroupLine) =>
  renderToStaticMarkup(
    createElement(FairnessChart, {
      lines: [l],
      limit: 0.8,
      labels: { group: () => 'Group', rate: (p) => `${p}% passed`, state: (s) => `[${s}]` },
    }),
  );
const text = (html: string) => html.replace(/<[^>]*>/g, ' ');

describe('FairnessChart', () => {
  it.each(['highest', 'ok'] as const)('%s: rate, state and a hidden bar with the limit line', (state) => {
    const html = render(line(state, { ratePct: 60, ratio: 0.9 }));
    expect(text(html)).toContain('60% passed');
    expect(text(html)).toContain(`[${state}]`);
    expect(html).toMatch(/<div aria-hidden="true"[^>]*>.*width:90%.*inset-inline-start:80%/);
  });

  it('warning: says so in words, with a hidden icon, not by colour alone', () => {
    const html = render(line('warning', { ratePct: 30, ratio: 0.5 }));
    expect(text(html)).toContain('[warning]');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(html).toContain('width:50%');
  });

  it('too_few: no number and no bar', () => {
    const html = render(line('too_few'));
    expect(text(html)).toContain('[too_few]');
    expect(text(html)).not.toMatch(/\d/);
    expect(html).not.toContain('style=');
  });

  it('no_ratio: the rate, no bar', () => {
    const html = render(line('no_ratio', { ratePct: 0 }));
    expect(text(html)).toContain('0% passed');
    expect(html).not.toContain('style=');
  });

  it('not_compared: no rate and no bar', () => {
    const html = render(line('not_compared', { size: '10-19' }));
    expect(text(html)).not.toMatch(/\d/);
    expect(html).not.toContain('style=');
  });
});
