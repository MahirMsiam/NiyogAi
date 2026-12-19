import { expect, test } from '@playwright/test';
import { FORM } from '../helpers/cv';
import { CV_LINES, pdf } from '../helpers/cv-fixtures';
import { expectNoAxeViolations } from './helpers/axe';
import { latestEmail, otpFrom } from './helpers/mailpit';

// Needs the compose stack, a seeded question bank (`pnpm seed`) and AI_FAKE=1 (set by playwright.config.ts).
test('candidate sits the knowledge test and the written task, and a reload keeps the answers', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const headers = { origin: baseURL! };
  const email = `assess-${Date.now()}@candidate.test`;
  const since = new Date(Date.now() - 1000);

  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  const login = await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } });
  expect(login.status()).toBe(200);

  const created = await page.request.post('/api/v1/applications', {
    headers: { ...headers, 'idempotency-key': `assess-${Date.now()}` },
    multipart: {
      jobSlug: 'shapla-field-counsellor',
      form: JSON.stringify({ ...FORM, experienceYears: 1, preferredLocale: 'en' }),
      cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: pdf([CV_LINES]) },
    },
  });
  expect(created.status()).toBe(201);

  // Screening runs in the background; the link appears once the candidate is invited.
  await page.goto('/en/me/applications');
  const open = page.getByRole('link', { name: 'Open the assessment' });
  await expect(async () => {
    await page.reload();
    await expect(open).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await open.click();
  await expect(page.getByRole('heading', { name: 'Online assessment' })).toBeVisible();
  await expectNoAxeViolations(page);

  // Stage 1: answer all 15, reload, answers are still there.
  await page.getByRole('button', { name: 'Start this stage' }).first().click();
  await expect(page.getByText('Time left')).toBeVisible();
  await expect(page.getByText(/we record when you paste/)).toBeVisible();
  const groups = page.getByRole('group');
  await expect(groups).toHaveCount(15);
  for (let i = 0; i < 15; i++) await groups.nth(i).getByRole('radio').first().check();
  await expectNoAxeViolations(page);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
  // Each click saves on its own; "Saved" shows between saves, so let the last one finish.
  await page.waitForLoadState('networkidle');
  await page.reload();
  for (let i = 0; i < 15; i++) await expect(groups.nth(i).getByRole('radio').first()).toBeChecked();
  await page.getByRole('button', { name: 'Submit this stage' }).click();

  // Stage 2: two scenarios, the second answer is over the word limit and is refused until shortened.
  await expect(page.getByRole('heading', { name: 'Online assessment' })).toBeVisible();
  await page.getByRole('button', { name: 'Start this stage' }).click();
  const boxes = page.getByRole('textbox', { name: 'Your answer' });
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).fill('I would listen first, then explain the product to the doctor.');
  await boxes.nth(1).fill(Array.from({ length: 301 }, (_, i) => `word${i}`).join(' '));
  await expect(page.getByText(/Over the 300-word limit/)).toBeVisible();
  await boxes.nth(0).blur();
  await expectNoAxeViolations(page);
  await boxes.nth(1).fill('I would follow up politely and record the visit.');
  await boxes.nth(1).blur();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(boxes.nth(0)).toHaveValue(/listen first/);
  await page.getByRole('button', { name: 'Submit this stage' }).click();

  await expect(page.getByRole('heading', { name: 'Online assessment' })).toBeVisible();
  await expect(page.getByText('Submitted')).toHaveCount(2);
  await expectNoAxeViolations(page);
});
