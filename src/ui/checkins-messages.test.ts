import { describe, expect, it } from 'vitest';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';

describe('check-in strings (P6)', () => {
  it('carry the notice in both languages, and say that answers are never shown', () => {
    expect(en.checkins.notice).toMatch(/manager and HR/);
    expect(en.checkins.notice).toMatch(/never see your answers/);
    expect(bn.checkins.notice.length).toBeGreaterThan(40);
    expect(bn.checkins.notice).not.toBe(en.checkins.notice);
    expect(bn.checkins.understand).not.toBe(en.checkins.understand);
  });

  it('put the same notice in the welcome email', () => {
    expect(en.email.onboarding_welcome.body).toMatch(/never see your answers/);
    expect(bn.email.onboarding_welcome.body).toContain('চেক-ইন');
  });

  it('have the four questions, translated', () => {
    for (const q of ['q1', 'q2', 'q3', 'q4'] as const) {
      expect(en.checkins[q]).toBeTruthy();
      expect(bn.checkins[q]).not.toBe(en.checkins[q]);
    }
  });
});
