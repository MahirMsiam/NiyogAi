import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import { expectNoAxeViolations } from './helpers/axe';
import { emailWithSubject, latestEmail, otpFrom } from './helpers/mailpit';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

// E2E-ONB-04. Needs the compose stack, `pnpm seed` (the seeded employee, staff secrets), AI_FAKE=1 and
// DOCUMENT_VERIFIER=fake. Run on the mobile project. NOT VERIFIED until it is run against the stack.
const RECRUITER = 'hr.recruiter@shapla.test';
const PDF = Buffer.from(`%PDF-1.4\n% synthetic scan ${'.'.repeat(80)}\n%%EOF\n`);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test('E2E-ONB-04 documents: the employee uploads, the fake flags a certificate, HR accepts it with a reason', async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(300_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[RECRUITER], 'The recruiter has no seeded secret (NOT VERIFIED)');
  const [emp] = await sql<{ id: string; email: string }>(
    `SELECT e.id, u.email FROM onboarding.employees e JOIN identity."user" u ON u.id = e.user_id
      WHERE u.role = 'employee' LIMIT 1`,
  );
  test.skip(!emp, 'no seeded employee (NOT VERIFIED)');
  const doc = async (type: string, slot: number) =>
    (
      await sql<{ id: string; status: string }>(
        `SELECT id, status FROM onboarding.documents
          WHERE employee_id = $1 AND type = $2 AND slot = $3 AND status <> 'replaced'`,
        [emp!.id, type, slot],
      )
    )[0];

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

  for (const [locale, m] of [
    ['bn', bn],
    ['en', en],
  ] as const) {
    await page.goto(`/${locale}/me/onboarding`);
    await expect(page.getByRole('heading', { level: 1, name: m.documents.title })).toBeVisible();
    await expect(page.getByText(m.documents.status.needs_review)).toBeVisible();
    await expectNoAxeViolations(page);
  }

  const form = (field: string) => page.locator('form').filter({ has: page.locator(`#${field}`) });
  // A well-formed NID: the fake confirms it.
  await page.locator('#nid-1-number').fill('1987654321099');
  await page
    .locator('#nid-1-file')
    .setInputFiles({ name: 'nid.pdf', mimeType: 'application/pdf', buffer: PDF });
  await form('nid-1-number').getByRole('button', { name: en.documents.replace }).click();
  await expect(form('nid-1-number').getByText(en.documents.success)).toBeVisible();
  await expect.poll(async () => (await doc('nid', 1))?.status, { timeout: 30_000 }).toBe('verified');

  // A certificate on the fake's mismatch list goes to HR, and HR is mailed without the file or the name.
  const flaggedAt = new Date();
  await page.locator('#certificate-3-title').fill('Fake Diploma');
  await page.locator('#certificate-3-year').fill('2021');
  await page
    .locator('#certificate-3-file')
    .setInputFiles({ name: 'c.png', mimeType: 'image/png', buffer: PNG });
  await form('certificate-3-title').getByRole('button', { name: en.documents.upload }).click();
  await expect
    .poll(async () => (await doc('certificate', 3))?.status, { timeout: 30_000 })
    .toBe('needs_review');
  await emailWithSubject('hr.admin@shapla.test', flaggedAt, /needs your review|পর্যালোচনার অপেক্ষায়/);
  // The recruiter gets the same notice; wait for it so the sign-in below cannot read it as its code.
  await emailWithSubject(RECRUITER, flaggedAt, /needs your review|পর্যালোচনার অপেক্ষায়/);
  // staffSignIn looks back one second for its code, so let that window pass.
  await new Promise((r) => setTimeout(r, 1500));

  // HR accepts with a reason; a short one is refused on the page.
  const hr = await staffSignIn(browser, baseURL!, RECRUITER, secrets[RECRUITER]!);
  await hr.goto('/en/staff/documents');
  await expect(hr.getByRole('heading', { level: 1, name: en.staff.documents.title })).toBeVisible();
  await expectNoAxeViolations(hr);
  const cert = await doc('certificate', 3);
  const row = hr.getByRole('row').filter({ hasText: 'Fake Diploma' });
  await row.getByLabel(en.staff.documents.reasonLabel).fill('too short');
  await row.getByRole('button', { name: new RegExp(`^${en.staff.documents.accept}`) }).click();
  await expect(row.getByText(en.staff.documents.reasonShort)).toBeVisible();
  expect((await doc('certificate', 3))?.status).toBe('needs_review');
  await row.getByLabel(en.staff.documents.reasonLabel).fill('Original seen at the head office');
  await row.getByRole('button', { name: new RegExp(`^${en.staff.documents.accept}`) }).click();
  await expect.poll(async () => (await doc('certificate', 3))?.status, { timeout: 15_000 }).toBe('accepted');

  // The employee sees the new state, and HR cannot reach the file through the employee route.
  await page.goto('/en/me/onboarding');
  await expect(page.getByText(en.documents.status.accepted).first()).toBeVisible();
  const denied = await hr.request.get(`/api/v1/me/documents/${cert!.id}/file`);
  expect(denied.status()).toBe(403);
});
