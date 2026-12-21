import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/axe';
import { latestEmail, otpFrom } from './helpers/mailpit';
import { SECRETS, employeeSignIn, sql, staffSignIn } from './helpers/viva';

// Plan 6 pages on a phone: no horizontal overflow and no axe violations in both locales. Needs the compose stack
// and `pnpm seed`; run on the mobile project. The assistant's public cap is reset so the /jobs panel can answer.
const ADMIN = 'hr.admin@shapla.test';
const LOCALES = ['bn', 'en'] as const;

async function expectFits(page: Page) {
  await page.waitForLoadState('networkidle');
  const [scroll, inner] = await page.evaluate(() => [document.scrollingElement!.scrollWidth, innerWidth]);
  expect(scroll, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(inner);
}

async function checked(page: Page, path: string) {
  for (const locale of LOCALES) {
    await page.goto(`/${locale}${path}`);
    await expect(
      page
        .getByRole('heading', { level: 1 })
        .or(page.getByRole('heading', { level: 2 }))
        .first(),
    ).toBeVisible();
    await expectFits(page);
    await expectNoAxeViolations(page);
  }
}

test('Plan 6 pages fit a phone and pass axe in both locales', async ({ page, browser, baseURL }) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(240_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[ADMIN], 'The admin has no seeded secret (NOT VERIFIED)');

  const hr = await staffSignIn(browser, baseURL!, ADMIN, secrets[ADMIN]!);
  await checked(hr, '/staff/knowledge');

  // A new candidate: the practice page, the career page with the chat panel (after one answered question), applications.
  const headers = { origin: baseURL! };
  const email = `layout-${Date.now()}@candidate.test`;
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  expect(
    (await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } })).status(),
  ).toBe(200);
  await sql(`DELETE FROM assistant.usage_counters WHERE kind = 'chat'`);
  await checked(page, '/practice');
  await checked(page, '/jobs');
  await page.goto('/en/jobs');
  await page
    .locator('textarea, input[type="text"]')
    .first()
    .fill('How do I apply for an open job and upload my CV as a PDF?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('[data-role="assistant"]').first()).toBeVisible({ timeout: 60_000 });
  await expectFits(page);
  await expectNoAxeViolations(page);
  await checked(page, '/me/applications');

  // The seeded employee: onboarding with its chat panel.
  const [emp] = await sql<{ email: string }>(
    `SELECT u.email FROM onboarding.employees e JOIN identity."user" u ON u.id = e.user_id
      WHERE u.role = 'employee' AND u.email LIKE 'seed.%' ORDER BY u.email LIMIT 1`,
  );
  test.skip(!emp, 'no seeded employee (NOT VERIFIED)');
  await page.context().clearCookies();
  await employeeSignIn(page, baseURL!, emp!.email);
  await checked(page, '/me/onboarding');
});
