import { expect, test } from '@playwright/test';
import { FORM } from '../helpers/cv';
import { CV_LINES, pdf } from '../helpers/cv-fixtures';
import { expectNoAxeViolations } from './helpers/axe';
import { insertPublishedJob } from './helpers/fixtures';
import { jobConfig } from './helpers/job-config';
import { latestEmail, otpFrom } from './helpers/mailpit';

// Needs the compose stack and AI_FAKE=1 (set by playwright.config.ts for the server it starts).
test('candidate replaces an unreadable CV and the application moves on', async ({ page, baseURL }, info) => {
  test.setTimeout(150_000);
  const slug = `e2e-reupload-${info.project.name}`;
  await insertPublishedJob(slug, 'E2E Reupload', 'ই২ই রিআপলোড', jobConfig());
  const headers = { origin: baseURL! };
  const email = `reup-${info.project.name}-${Date.now()}@candidate.test`;
  const since = new Date(Date.now() - 1000);

  // Sign in over the API; the browser context shares the session cookie.
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  const login = await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } });
  expect(login.status()).toBe(200);

  // An image-only CV: one page without text, like a scan.
  const created = await page.request.post('/api/v1/applications', {
    headers: { ...headers, 'idempotency-key': `reup-${Date.now()}` },
    multipart: {
      jobSlug: slug,
      form: JSON.stringify({ ...FORM, preferredLocale: 'en' }),
      cv: { name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdf([[]]) },
    },
  });
  expect(created.status()).toBe(201);

  await page.goto('/en/me/applications');
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Action needed')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByLabel('New CV file')).toBeVisible();
  await expectNoAxeViolations(page);

  // Client-side check: a wrong type is refused before anything is sent.
  await page.getByLabel('New CV file').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from('x'),
  });
  await page.getByRole('button', { name: 'Upload CV' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Upload a PDF or a Word (.docx) file.' }),
  ).toBeVisible();
  await expect(page.getByLabel('New CV file')).toBeFocused();
  await expectNoAxeViolations(page);

  await page.getByLabel('New CV file').setInputFiles({
    name: 'text.pdf',
    mimeType: 'application/pdf',
    buffer: pdf([CV_LINES]),
  });
  await page.getByRole('button', { name: 'Upload CV' }).click();
  const received = page.getByRole('status').filter({ hasText: 'CV received' });
  await expect(received).toBeVisible();

  // The page refreshes itself until the status moves; the confirmation must outlive that.
  await expect(page.getByText('In progress')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText('Action needed')).toHaveCount(0);
  await expect(received).toBeVisible();
  await expect(page.getByLabel('New CV file')).toHaveCount(0);
  await expectNoAxeViolations(page);

  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Moving forward')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
});
