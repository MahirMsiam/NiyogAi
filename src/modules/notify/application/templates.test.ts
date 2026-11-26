import { describe, expect, it } from 'vitest';
import { LOCALES } from '@/shared/kernel';
import { renderTemplate, TEMPLATE_IDS, TEMPLATE_PLACEHOLDERS } from './templates';

const sampleData = (id: (typeof TEMPLATE_IDS)[number]) =>
  Object.fromEntries(TEMPLATE_PLACEHOLDERS[id].map((k) => [k, `v-${k}`]));

describe('renderTemplate', () => {
  for (const id of TEMPLATE_IDS) {
    for (const locale of LOCALES) {
      it(`${id} renders in ${locale} with every placeholder filled`, () => {
        const r = renderTemplate(id, locale, sampleData(id));
        expect(r.subject.length).toBeGreaterThan(3);
        expect(r.text).not.toMatch(/\{[a-zA-Z]+\}/);
        expect(r.html).not.toMatch(/\{[a-zA-Z]+\}/);
        for (const k of TEMPLATE_PLACEHOLDERS[id]) expect(r.text).toContain(`v-${k}`);
      });
    }
  }

  it('HTML-escapes data', () => {
    const r = renderTemplate('application_received', 'en', { jobTitle: '<script>x</script>' });
    expect(r.html).toContain('&lt;script&gt;');
    expect(r.html).not.toContain('<script>');
  });

  it('throws when a placeholder value is missing', () => {
    expect(() => renderTemplate('otp', 'en', {})).toThrow(/code/);
  });

  it('the OTP email says when the code expires', () => {
    expect(renderTemplate('otp', 'en', { code: '123456' }).text).toContain('10 minutes');
  });
});
