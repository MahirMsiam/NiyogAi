import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import { expectNoAxeViolations } from './helpers/axe';
import { latestEmail, messageWithSubject, otpFrom } from './helpers/mailpit';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

// E2E-ONB-05. Needs the compose stack with a worker, `pnpm seed` (the seeded employee with open check-ins on
// days 7 and 30, staff secrets) and Mailpit. Run on the mobile project. NOT VERIFIED until it is run against the stack.
const RECRUITER = 'hr.recruiter@shapla.test';
const ADMIN = 'hr.admin@shapla.test';
const MANAGER = 'seed.manager@shapla.test';
const ALERT = new RegExp(`${en.email.checkin_alert.subject}|${bn.email.checkin_alert.subject}`);

test('E2E-ONB-05 check-ins: a low answer sends nothing, a high one alerts the manager and HR without the answers', async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(300_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[RECRUITER], 'The recruiter has no seeded secret (NOT VERIFIED)');
  const [emp] = await sql<{ id: string; email: string; name: string }>(
    `SELECT e.id, u.email, c.full_name AS name FROM onboarding.employees e
       JOIN identity."user" u ON u.id = e.user_id
       JOIN pipeline.candidates c ON c.user_id = u.id
      WHERE u.role = 'employee' LIMIT 1`,
  );
  test.skip(!emp, 'no seeded employee (NOT VERIFIED)');
  const checkIn = async (day: number) =>
    (
      await sql<{ id: string; status: string; band: string | null }>(
        `SELECT id, status, band FROM onboarding.check_ins WHERE employee_id = $1 AND day = $2`,
        [emp!.id, day],
      )
    )[0]!;
  const alerts = async () =>
    (
      await sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM notify.emails WHERE template = 'checkin_alert'`,
      )
    )[0]!.n;
  expect((await checkIn(7)).status).toBe('open');
  expect((await checkIn(30)).status).toBe('open');
  const alertsBefore = await alerts();

  // The seeded employee signs in by e-mail code.
  await sql(`DELETE FROM identity.otp_sends WHERE email = $1`, [emp!.email]);
  const headers = { origin: baseURL! };
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email: emp!.email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(emp!.email, since)).text);
  expect(
    (
      await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email: emp!.email, otp } })
    ).status(),
  ).toBe(200);

  // The list and the notice read well in both languages.
  for (const [locale, m] of [
    ['bn', bn],
    ['en', en],
  ] as const) {
    await page.goto(`/${locale}/me/onboarding`);
    await expect(page.getByRole('heading', { level: 2, name: m.checkins.title })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.goto(`/${locale}/me/onboarding/check-in/${(await checkIn(7)).id}`);
    await expect(page.getByText(m.checkins.notice)).toBeVisible();
    await expectNoAxeViolations(page);
  }

  const answer = async (day: number, values: number[]) => {
    await page.goto(`/en/me/onboarding/check-in/${(await checkIn(day)).id}`);
    for (const [i, v] of values.entries())
      await page.locator(`input[name="q${i + 1}"][value="${v}"]`).check();
    await page.getByRole('button', { name: en.checkins.submit }).click();
    await expect.poll(async () => (await checkIn(day)).status, { timeout: 15_000 }).toBe('answered');
  };

  // Day 7, low: nothing is sent.
  await answer(7, [4, 4, 5, 4]);
  expect((await checkIn(7)).band).toBe('low');
  await page.waitForTimeout(3000);
  expect(await alerts()).toBe(alertsBefore);

  // Day 30, high: the manager and HR are told to follow up, and the mail leaves out everything the employee said.
  const flaggedAt = new Date();
  await answer(30, [1, 2, 1, 2]);
  expect((await checkIn(30)).band).toBe('high');
  for (const to of [ADMIN, MANAGER]) {
    const mail = await messageWithSubject(to, flaggedAt, ALERT);
    const all = `${mail.subject}\n${mail.text}`;
    expect(all).toContain(emp!.name);
    for (const leak of ['1.5', '1, 2, 1, 2', '[1,2,1,2]', 'high', 'band', 'score', 'উচ্চ'])
      expect(all, `${to} mail leaks ${leak}`).not.toContain(leak);
  }

  // HR sees the name, the day and the result, and never an answer.
  const hr = await staffSignIn(browser, baseURL!, RECRUITER, secrets[RECRUITER]!);
  await hr.goto('/en/staff/check-ins');
  await expect(hr.getByRole('heading', { level: 1, name: en.staff.checkins.title })).toBeVisible();
  const row = hr.getByRole('row').filter({ hasText: emp!.name });
  await expect(row.getByText(en.staff.checkins.day.replace('{day}', '30'))).toBeVisible();
  await expect(row.getByText(en.staff.checkins.band.high)).toBeVisible();
  await expectNoAxeViolations(hr);
  const list = await hr.request.get('/api/v1/staff/check-ins?band=high');
  expect(list.status()).toBe(200);
  expect(JSON.stringify(await list.json())).not.toMatch(/answers|score/);
  // The employee's own route stays closed to staff.
  expect((await hr.request.get(`/api/v1/me/check-ins/${(await checkIn(30)).id}`)).status()).toBe(403);
});
