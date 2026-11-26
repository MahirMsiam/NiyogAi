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
});
