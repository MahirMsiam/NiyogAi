import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

const req = (v?: string) =>
  new Request('http://x', v === undefined ? {} : { headers: { 'x-forwarded-for': v } });

describe('clientIp', () => {
  it.each(['203.0.113.9', '2001:db8::1'])('accepts %s', (ip) => expect(clientIp(req(ip))).toBe(ip));
  it('trims', () => expect(clientIp(req(' 203.0.113.9 '))).toBe('203.0.113.9'));
  it.each(['unknown', '', 'x'.repeat(60), '1.2.3.4, 5.6.7.8', 'not an ip!'])('refuses %j', (v) =>
    expect(clientIp(req(v))).toBeNull(),
  );
  it('is null without the header', () => expect(clientIp(req())).toBeNull());
});
