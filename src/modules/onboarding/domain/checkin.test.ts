import { describe, expect, it } from 'vitest';
import {
  bandOf,
  CHECKIN_DAYS,
  dueDates,
  parseAnswers,
  resolveThresholds,
  scoreOf,
  type Thresholds,
} from './checkin';

const T: Thresholds = { highBelow: 2.5, mediumBelow: 3.5, leaveAtMost: 2 };

describe('dueDates', () => {
  it('gives days 7, 30, 60 and 90 at 09:00 Asia/Dhaka (03:00 UTC)', () => {
    const d = dueDates('2027-01-15', new Date('2026-12-20T00:00:00Z'));
    expect(d.map((x) => x.day)).toEqual([...CHECKIN_DAYS]);
    expect(d.map((x) => x.dueAt.toISOString())).toEqual([
      '2027-01-22T03:00:00.000Z',
      '2027-02-14T03:00:00.000Z',
      '2027-03-16T03:00:00.000Z',
      '2027-04-15T03:00:00.000Z',
    ]);
  });

  it('drops dates that are not in the future', () => {
    const d = dueDates('2027-01-15', new Date('2027-02-14T03:00:00Z'));
    expect(d.map((x) => x.day)).toEqual([60, 90]);
    expect(dueDates('2027-01-15', new Date('2028-01-01T00:00:00Z'))).toEqual([]);
  });
});

describe('scoreOf and parseAnswers', () => {
  it('is the mean of four answers', () => {
    expect(scoreOf([1, 2, 3, 4])).toBe(2.5);
    expect(scoreOf([5, 5, 5, 5])).toBe(5);
  });

  it.each([
    [[1, 2, 3]],
    [[1, 2, 3, 4, 5]],
    [[1, 2, 3, 0]],
    [[1, 2, 3, 6]],
    [[1, 2, 3, 2.5]],
    [[1, 2, 3, '4']],
    [[1, 2, 3, null]],
    ['1234'],
    [null],
    [{ length: 4 }],
  ])('refuses %j', (a) => {
    expect(parseAnswers(a)).toBeNull();
  });

  it('accepts four integers from 1 to 5', () => {
    expect(parseAnswers([1, 5, 3, 2])).toEqual([1, 5, 3, 2]);
  });
});

describe('bandOf', () => {
  it.each([
    [2.49, 5, 'high'],
    [2.5, 5, 'medium'],
    [3.49, 5, 'medium'],
    [3.5, 5, 'low'],
    [4.0, 2, 'high'],
    [4.0, 3, 'low'],
    [3.2, 3, 'medium'],
    [3.2, 2, 'high'],
    [5, 1, 'high'],
  ] as const)('score %s with question 4 = %s is %s', (score, q4, band) => {
    expect(bandOf(score, q4, T)).toBe(band);
  });

  it('uses the thresholds it is given', () => {
    expect(bandOf(3, 5, { highBelow: 3.5, mediumBelow: 4, leaveAtMost: 1 })).toBe('high');
    expect(bandOf(4, 3, { highBelow: 2, mediumBelow: 3, leaveAtMost: 3 })).toBe('high');
  });
});

describe('resolveThresholds', () => {
  it('fills the defaults when a frozen config lacks the keys', () => {
    expect(resolveThresholds({ offerExpiryDays: 7 })).toEqual(T);
    expect(resolveThresholds(null)).toEqual(T);
  });

  it('reads the keys when they are there', () => {
    expect(resolveThresholds({ checkInHighBelow: 2, checkInMediumBelow: 3, checkInLeaveAtMost: 1 })).toEqual({
      highBelow: 2,
      mediumBelow: 3,
      leaveAtMost: 1,
    });
  });

  it('falls back to the defaults when the stored keys break high < medium', () => {
    expect(resolveThresholds({ checkInHighBelow: 4, checkInMediumBelow: 3 })).toEqual(T);
    expect(resolveThresholds({ checkInHighBelow: 3, checkInMediumBelow: 3 })).toEqual(T);
  });
});
