import { describe, expect, it } from 'vitest';
import { createRateLimiter } from './rate-limit';

describe('rate limiter', () => {
  it('refuses the 21st request from one key within a minute', () => {
    const t = 0;
    const allow = createRateLimiter({ limit: 20, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 20; i++) expect(allow('1.2.3.4')).toBe(true);
    expect(allow('1.2.3.4')).toBe(false);
    expect(allow('5.6.7.8')).toBe(true);
  });

  it('allows again after the window', () => {
    let t = 0;
    const allow = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => t });
    allow('k');
    allow('k');
    expect(allow('k')).toBe(false);
    t = 60_001;
    expect(allow('k')).toBe(true);
  });

  it('keeps live counters when full and refuses new keys instead of resetting', () => {
    let t = 0;
    const allow = createRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 2, now: () => t });
    expect(allow('a')).toBe(true);
    expect(allow('b')).toBe(true);
    expect(allow('c')).toBe(false); // full of live windows: refuse, do not clear
    expect(allow('a')).toBe(false); // a's counter survived
    t = 60_001;
    expect(allow('c')).toBe(true); // expired windows are dropped to make room
  });
});
