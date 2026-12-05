import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from './Button';

describe('Button', () => {
  it('stays disabled and styled while loading, whatever the caller passes', () => {
    const html = renderToStaticMarkup(
      createElement(Button, { loading: true, disabled: false, className: 'extra' }, 'Save'),
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('rounded-md');
  });
});
