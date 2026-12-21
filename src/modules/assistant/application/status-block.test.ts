import { describe, expect, it } from 'vitest';
import { app } from '../../../../tests/helpers/chat';
import { statusLines, statusSourceTitle } from './status-block';

describe('status block', () => {
  it('shows title, portal label, next step and date, in the reader language, with no deadline', () => {
    const a = app('Medical Officer', 'needs_text_cv');
    const [en] = statusLines([{ ...a, nextStep: 'reupload_cv' }], 'en');
    expect(en).toBe(
      'Medical Officer | Action needed | We could not read your CV. Please upload a text-based PDF or Word file. | Updated 2026-12-15',
    );
    expect(statusLines([a], 'bn')[0]).toContain('Medical Officer (বাংলা)');
    expect(en).not.toMatch(/deadline/i);
  });
  it('leaves the next step out when there is none, and caps at five applications', () => {
    const none = { ...app('X', 'hired'), nextStep: 'none' as const };
    expect(statusLines([none], 'en')[0]).toBe('X | Moving forward | Updated 2026-12-15');
    expect(
      statusLines(
        Array.from({ length: 8 }, () => none),
        'en',
      ),
    ).toHaveLength(5);
    expect(statusSourceTitle([none, app('Y')], 'en')).toBe('Your application status: X, Y');
  });
  it('dates by the Dhaka calendar day', () => {
    const a = {
      ...app('X', 'hired'),
      nextStep: 'none' as const,
      statusChangedAt: new Date('2026-12-15T18:30:00Z'),
    };
    expect(statusLines([a], 'en')[0]).toBe('X | Moving forward | Updated 2026-12-16');
  });
});
