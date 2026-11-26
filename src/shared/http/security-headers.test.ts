import { describe, expect, it } from 'vitest';
import { buildCsp, isForbiddenCrossOrigin } from './security-headers';

describe('isForbiddenCrossOrigin', () => {
  const app = 'http://localhost:3000';
  it('allows same-origin POST', () =>
    expect(isForbiddenCrossOrigin('POST', '/api/v1/x', 'http://localhost:3000', app)).toBe(false));
  it('refuses foreign-origin POST', () =>
    expect(isForbiddenCrossOrigin('POST', '/api/v1/x', 'https://evil.example', app)).toBe(true));
  it('refuses POST with no Origin', () =>
    expect(isForbiddenCrossOrigin('DELETE', '/api/v1/x', null, app)).toBe(true));
  it('ignores GET', () =>
    expect(isForbiddenCrossOrigin('GET', '/api/v1/x', 'https://evil.example', app)).toBe(false));
  it('ignores non-API paths', () =>
    expect(isForbiddenCrossOrigin('POST', '/bn/jobs', null, app)).toBe(false));
});

describe('buildCsp', () => {
  it('has no unsafe-eval in production', () => expect(buildCsp('n', false)).not.toContain('unsafe-eval'));
  it('embeds the nonce', () => expect(buildCsp('abc', false)).toContain("'nonce-abc'"));
});
