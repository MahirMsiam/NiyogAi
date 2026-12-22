import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { CV_LINES, pdf } from '../helpers/cv-fixtures';
import { FORM } from '../helpers/cv';
import { expectNoAxeViolations } from './helpers/axe';
import { insertPublishedJob } from './helpers/fixtures';
import { jobConfig } from './helpers/job-config';
import { eventually } from '../helpers/eventually';
import { afterLastCode, latestEmail, otpFrom, SIGN_IN_CODE } from './helpers/mailpit';
import { submitTotp, withLock } from './helpers/viva';

const STAFF = 'hr.recruiter@shapla.test';
const SECRETS = '.seed-secrets.json';
const PII = ['Rahim', 'Uddin', 'rahim@candidate.test', '01712', 'Test University', 'Bogura'];

async function emailOtpSignIn(page: Page, email: string) {
  const since = await afterLastCode(email);
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page
    .getByLabel('6-digit code', { exact: true })
    .fill(otpFrom((await latestEmail(email, since, SIGN_IN_CODE)).text));
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function candidateApplies(request: APIRequestContext, origin: string, slug: string, email: string) {
  const since = new Date(Date.now() - 1000);
  const headers = { origin };
  await request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  expect(
    (await request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } })).status(),
  ).toBe(200);
  // "FAKE-RATING: 3" makes the fake AI score 75, which is borderline with advanceMin 90.
  const res = await request.post('/api/v1/applications', {
    headers: { origin, 'idempotency-key': `staff-spec-${email}` },
    multipart: {
      jobSlug: slug,
      form: JSON.stringify(FORM),
      cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: pdf([[...CV_LINES, 'FAKE-RATING: 3']]) },
    },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { applicationId: string }).applicationId;
}

// Part of E2E-03. The staff TOTP secret comes from `pnpm seed` (.seed-secrets.json, git-ignored).
test('HR recruiter reviews a blind queue item and advances it', async ({ page, request, baseURL }, info) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(150_000);
  const secret = (JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>)[STAFF];
  test.skip(!secret, `${STAFF} has no seeded secret (NOT VERIFIED)`);

  const slug = `e2e-ui-review-${info.project.name}`;
  await insertPublishedJob(
    slug,
    'E2E UI Review',
    'ই২ই রিভিউ',
    jobConfig({ advanceMin: 90, declineBelow: 50 }),
  );
  const candidate = `review-${info.project.name}-${Date.now()}@candidate.test`;
  const applicationId = await candidateApplies(request, baseURL!, slug, candidate);
  const status = async () =>
    ((await (await request.get(`/api/v1/applications/${applicationId}`)).json()) as { status: string })
      .status;
  await eventually(async () => expect(await status()).toBe('screen_review'), 45_000);
  const code = 'C-' + createHash('sha256').update(applicationId).digest('hex').slice(0, 4).toUpperCase();

  await page.goto('/en/staff/sign-in');
  await expectNoAxeViolations(page);
  // Other specs sign in as this user too: take turns on its email code and TOTP step.
  await withLock(`staff-sign-in:${STAFF}`, async () => {
    await emailOtpSignIn(page, STAFF);
    await expect(page).toHaveURL(/\/en\/staff\/2fa$/);
    await expectNoAxeViolations(page);
    await submitTotp(page, STAFF, secret!);
  });
  await expect(page).toHaveURL(/\/en\/staff\/queue$/);
  await expectNoAxeViolations(page);

  // The queue shows codes only. Our item may be on a later page, so open it by URL after checking page 1.
  const queueText = await page.locator('main').innerText();
  expect(queueText).toMatch(/C-[0-9A-F]{4}/);
  for (const pii of PII) expect(queueText).not.toContain(pii);
  await page.goto(`/en/staff/queue/${applicationId}`);

  await expect(page.getByRole('heading', { level: 1, name: `Review ${code}` })).toBeVisible();
  const reviewText = await page.locator('main').innerText();
  for (const pii of PII) expect(reviewText).not.toContain(pii);
  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Advance', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reason for your decision', { exact: true }).fill('too short');
  await dialog.getByRole('button', { name: /Confirm/ }).click();
  await expect(dialog.getByText('Write at least 10 characters.')).toBeVisible();
  await dialog
    .getByLabel('Reason for your decision', { exact: true })
    .fill('Strong field sales record in the CV.');
  await dialog.getByRole('button', { name: /Confirm/ }).click();
  await expect(page.getByText('Decision saved. The candidate will be emailed.')).toBeVisible();

  await eventually(async () => expect(await status()).toBe('assessment_invited'), 30_000);
});
