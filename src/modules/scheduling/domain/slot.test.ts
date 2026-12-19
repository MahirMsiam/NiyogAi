import { describe, expect, it } from 'vitest';
import { canReschedule, overlaps } from './slot';

const r = (s: string, e: string) => ({
  startsAt: new Date(`2026-12-20T${s}Z`),
  endsAt: new Date(`2026-12-20T${e}Z`),
});

describe('overlaps', () => {
  it('is false when one ends exactly as the other starts', () => {
    expect(overlaps(r('10:00', '11:00'), r('11:00', '12:00'))).toBe(false);
    expect(overlaps(r('11:00', '12:00'), r('10:00', '11:00'))).toBe(false);
  });
  it('is true for partial and contained overlap', () => {
    expect(overlaps(r('10:00', '11:00'), r('10:30', '11:30'))).toBe(true);
    expect(overlaps(r('10:00', '12:00'), r('10:30', '11:00'))).toBe(true);
    expect(overlaps(r('10:30', '11:00'), r('10:00', '12:00'))).toBe(true);
  });
  it('is false for disjoint ranges', () => {
    expect(overlaps(r('08:00', '09:00'), r('10:00', '11:00'))).toBe(false);
  });
});

describe('canReschedule', () => {
  const start = new Date('2026-12-21T10:00:00.000Z');
  const at = (ms: number) => new Date(start.getTime() - ms);
  const DAY = 24 * 60 * 60 * 1000;
  it('allows exactly 24 hours ahead and refuses 1 ms later', () => {
    expect(canReschedule(at(DAY), start, 0)).toBe(true);
    expect(canReschedule(at(DAY - 1), start, 0)).toBe(false);
  });
  it('allows only one reschedule', () => {
    expect(canReschedule(at(3 * DAY), start, 1)).toBe(false);
  });
});
