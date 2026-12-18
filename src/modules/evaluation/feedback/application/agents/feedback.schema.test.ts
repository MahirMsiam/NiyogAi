import { describe, expect, it } from 'vitest';
import { loadPrompt, fakeScript } from '@/shared/ai';
import { LOCALES } from '@/shared/kernel';
import { feedbackOutputFor } from './feedback.schema';

describe('feedback.write', () => {
  it('has a prompt for the feedback.write purpose', () => {
    expect(loadPrompt('feedback.write', 1)).toMatchObject({ purpose: 'feedback.write', version: 1 });
  });

  it.each(LOCALES)('the fake reply is valid in %s and only in that language', (language) => {
    const reply = JSON.parse(fakeScript('feedback.write', JSON.stringify({ candidateLocale: language })));
    expect(feedbackOutputFor(language).safeParse(reply).success).toBe(true);
    const wrong = LOCALES.find((l) => l !== language)!;
    expect(feedbackOutputFor(wrong).safeParse(reply).success).toBe(false);
  });

  it('rejects a long summary and the wrong number of improvements', () => {
    const ok = JSON.parse(fakeScript('feedback.write', JSON.stringify({ candidateLocale: 'en' })));
    const schema = feedbackOutputFor('en');
    expect(schema.safeParse({ ...ok, summary: Array(61).fill('word').join(' ') }).success).toBe(false);
    expect(schema.safeParse({ ...ok, improvements: ok.improvements.slice(0, 2) }).success).toBe(false);
  });
});
