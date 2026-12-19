import { describe, expect, it } from 'vitest';
import { expiresAt, isExpired, OFFER_STATUSES, salaryInBand } from './offer';

describe('offer rules', () => {
  const band = { salaryMin: 28000, salaryMax: 35000 };
  it('salary band is inclusive at both ends', () => {
    expect(salaryInBand(28000, band)).toBe(true);
    expect(salaryInBand(35000, band)).toBe(true);
    expect(salaryInBand(27999, band)).toBe(false);
    expect(salaryInBand(35001, band)).toBe(false);
  });

  it('expires exactly N days after approval, and at that instant', () => {
    const approved = new Date('2026-12-20T10:00:00.000Z');
    const at = expiresAt(approved, 7);
    expect(at.toISOString()).toBe('2026-12-27T10:00:00.000Z');
    expect(isExpired(new Date(at.getTime() - 1), at)).toBe(false);
    expect(isExpired(at, at)).toBe(true);
  });

  it('lists the six statuses', () => {
    expect([...OFFER_STATUSES].sort()).toEqual([
      'accepted',
      'approved',
      'declined',
      'draft',
      'expired',
      'withdrawn',
    ]);
  });
});
