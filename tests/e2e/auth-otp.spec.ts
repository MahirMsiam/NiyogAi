import { expect, test } from '@playwright/test';
import { latestEmail, otpFrom } from './helpers/mailpit';

test('email code sign-in works end to end through Mailpit', async ({ request, baseURL }) => {
  const email = `e2e-${Date.now()}@candidate.test`;
  const since = new Date(Date.now() - 1000);
  const headers = { origin: baseURL!, 'content-type': 'application/json' };
  const send = await request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  expect(send.status()).toBe(200);
  const mail = await latestEmail(email, since);
  expect(mail.subject).toContain('নিয়োগ');
  const code = otpFrom(mail.text);
  expect(code).toMatch(/^\d{6}$/);
  const signIn = await request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp: code } });
  expect(signIn.status()).toBe(200);
  expect(signIn.headers()['set-cookie']).toMatch(/HttpOnly/i);
});
