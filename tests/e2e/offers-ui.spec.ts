import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import { expectNoAxeViolations } from './helpers/axe';
import { latestEmail, otpFrom } from './helpers/mailpit';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

// Needs the compose stack, `pnpm seed` (A8: the offers seed and the staff secrets) and AI_FAKE=1.
// Not run in A7 (NOT VERIFIED until A8 step 4).
const RECRUITER = 'hr.recruiter@shapla.test';
const ADMIN = 'hr.admin@shapla.test';

test('offer pages: axe in both locales, accept stays disabled until a name is typed, wrong name refused', async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(240_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[RECRUITER] || !secrets[ADMIN], 'HR users have no seeded secret (NOT VERIFIED)');

  const [offer] = await sql<{ id: string; drafted_by: string; application_id: string }>(
    `SELECT id, drafted_by, application_id FROM onboarding.offers WHERE status = 'approved' LIMIT 1`,
  );
  test.skip(!offer, 'no approved offer is seeded (NOT VERIFIED)');
  const [cand] = await sql<{ email: string }>(
    `SELECT u.email FROM pipeline.applications a
       JOIN pipeline.candidates c ON c.id = a.candidate_id
       JOIN identity."user" u ON u.id = c.user_id WHERE a.id = $1`,
    [offer!.application_id],
  );
  test.skip(!cand, 'the seeded offer has no candidate (NOT VERIFIED)');
  // The seeded candidate signs in by e-mail code, as vivaCase does for a new one.
  await sql(`DELETE FROM identity.otp_sends WHERE email = $1`, [cand!.email]);
  const headers = { origin: baseURL! };
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email: cand!.email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(cand!.email, since)).text);
  expect(
    (
      await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email: cand!.email, otp } })
    ).status(),
  ).toBe(200);

  for (const [locale, m] of [
    ['en', en],
    ['bn', bn],
  ] as const) {
    await page.goto(`/${locale}/me/offers/${offer!.id}`);
    await expect(page.getByRole('heading', { level: 1, name: m.offers.title })).toBeVisible();
    await expect(page.locator('.offer-letter')).toBeVisible();
    await expect(page.getByRole('button', { name: m.offers.print })).toBeVisible();
    await expect(page.getByRole('button', { name: m.offers.decline })).toBeVisible();
    await expectNoAxeViolations(page);
  }

  await page.goto(`/en/me/offers/${offer!.id}`);
  const accept = page.getByRole('button', { name: en.offers.accept });
  await expect(accept).toBeDisabled();
  await page.getByLabel(en.offers.nameLabel).fill('Somebody Else');
  await expect(accept).toBeEnabled();
  await accept.click();
  await expect(page.getByText(en.offers.errorName)).toBeVisible();
  const [still] = await sql<{ status: string }>(`SELECT status FROM onboarding.offers WHERE id = $1`, [
    offer!.id,
  ]);
  expect(still!.status).toBe('approved');

  // Staff: three groups; the recruiter has no approve button; the drafter cannot approve even by POST.
  const recruiter = await staffSignIn(browser, baseURL!, RECRUITER, secrets[RECRUITER]!);
  await recruiter.goto('/en/staff/offers');
  for (const g of [
    en.staff.offers.groupWaiting,
    en.staff.offers.groupApproval,
    en.staff.offers.groupApproved,
  ])
    await expect(recruiter.getByRole('heading', { name: g })).toBeVisible();
  await expect(
    recruiter.getByRole('button', { name: new RegExp(`^${en.staff.offers.approve}`) }),
  ).toHaveCount(0);
  await expectNoAxeViolations(recruiter);
  const denied = await recruiter.request.post(`/api/v1/staff/offers/${offer!.id}/approve`, {
    data: {},
    headers: { 'idempotency-key': crypto.randomUUID() },
  });
  expect(denied.status()).toBe(403);

  const admin = await staffSignIn(browser, baseURL!, ADMIN, secrets[ADMIN]!);
  await admin.goto('/bn/staff/offers');
  await expectNoAxeViolations(admin);
});
