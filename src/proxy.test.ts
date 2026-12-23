import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { proxy } from './proxy';

vi.mock('@/shared/config/config', () => ({
  config: () => ({ APP_ENV: 'test', APP_URL: 'http://localhost:3000', AUTH_RATE_LIMIT_PER_MIN: 2 }),
}));

const authRequest = (forwardedFor: string) =>
  proxy(
    new NextRequest('http://localhost:3000/api/auth/get-session', {
      headers: { 'x-forwarded-for': forwardedFor },
    }),
  );

describe('auth rate limit', () => {
  it('cannot be bypassed by rotating the client-written part of x-forwarded-for', () => {
    expect(authRequest('1.1.1.1, 203.0.113.7').status).toBe(200);
    expect(authRequest('2.2.2.2, 203.0.113.7').status).toBe(200);
    expect(authRequest('3.3.3.3, 203.0.113.7').status).toBe(429);
  });

  it('counts clients separately by the address the trusted proxy appended', () => {
    expect(authRequest('203.0.113.8').status).toBe(200);
  });

  it('forwards only that address, so the auth library cannot read a spoofed one', () => {
    const res = authRequest('6.6.6.6, 203.0.113.9');
    expect(res.headers.get('x-middleware-request-x-forwarded-for')).toBe('203.0.113.9');
  });
});

describe('origin check', () => {
  const post = (origin?: string) =>
    proxy(
      new NextRequest('http://localhost:3000/api/v1/staff/fairness-groups', {
        method: 'POST',
        headers: origin ? { origin } : {},
      }),
    ).status;

  it('P7-11: refuses a mapping change from another site or without an Origin', () => {
    expect(post('https://evil.example')).toBe(403);
    expect(post('http://localhost:3000.evil.example')).toBe(403);
    expect(post()).toBe(403);
    expect(post('http://localhost:3000')).toBe(200);
  });
});
