import { expect, test } from '@playwright/test';

test.describe('security headers and origin check', () => {
  test('cross-origin POST to the API is refused', async ({ request, baseURL }) => {
    const res = await request.post('/api/v1/ping', { headers: { origin: 'https://evil.example' } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('forbidden');
    expect(baseURL).toBeTruthy();
  });

  test('same-origin POST is allowed', async ({ request, baseURL }) => {
    const res = await request.post('/api/v1/ping', { headers: { origin: baseURL! } });
    expect(res.status()).toBe(200);
  });

  test('POST without an Origin header is refused', async ({ request }) => {
    const res = await request.post('/api/v1/ping', { headers: { origin: '' } });
    expect(res.status()).toBe(403);
  });

  test('responses carry CSP, nosniff and a request id', async ({ request }) => {
    const res = await request.get('/api/v1/ping');
    const h = res.headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(h['permissions-policy']).toContain('microphone=(self)');
  });

  test('an incoming request id is echoed', async ({ request }) => {
    const res = await request.get('/api/v1/ping', { headers: { 'x-request-id': 'abc-123' } });
    expect(res.headers()['x-request-id']).toBe('abc-123');
  });
});

test('pages also carry the CSP with a nonce', async ({ request }) => {
  const res = await request.get('/en/jobs');
  expect(res.headers()['content-security-policy']).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
  expect(res.headers()['x-request-id']).toBeTruthy();
});

test('API paths ending in an extension still go through the proxy', async ({ request }) => {
  const res = await request.post('/api/v1/file.json', { headers: { origin: 'https://evil.example' } });
  expect(res.status()).toBe(403);
});
