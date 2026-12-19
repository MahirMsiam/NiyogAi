import { describe, expect, it } from 'vitest';
import { announcementFor, formatRemaining, timerLevel } from './StageTimer';

describe('timerLevel', () => {
  it('switches at 5 min, 1 min and 0', () => {
    expect(timerLevel(300_000)).toBe('normal');
    expect(timerLevel(299_999)).toBe('warning');
    expect(timerLevel(60_000)).toBe('warning');
    expect(timerLevel(59_999)).toBe('critical');
    expect(timerLevel(1)).toBe('critical');
    expect(timerLevel(0)).toBe('expired');
    expect(timerLevel(-5)).toBe('expired');
  });
});

describe('formatRemaining', () => {
  it('formats m:ss, rounds up and never goes negative', () => {
    expect(formatRemaining(20 * 60_000)).toBe('20:00');
    expect(formatRemaining(61_000)).toBe('1:01');
    expect(formatRemaining(59_001)).toBe('1:00');
    expect(formatRemaining(1)).toBe('0:01');
    expect(formatRemaining(0)).toBe('0:00');
    expect(formatRemaining(-10)).toBe('0:00');
    expect(formatRemaining(3_725_000)).toBe('1:02:05');
  });
});

describe('announcementFor', () => {
  it('announces only on crossing into warning or critical', () => {
    expect(announcementFor('normal', 'warning')).toBe('warning');
    expect(announcementFor('warning', 'critical')).toBe('critical');
    expect(announcementFor('warning', 'warning')).toBe('');
    expect(announcementFor('critical', 'expired')).toBe('');
  });
  it('stays quiet on the first tick', () => {
    expect(announcementFor(null, 'warning')).toBe('');
    expect(announcementFor(null, 'critical')).toBe('');
  });
});
