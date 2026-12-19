import { expect, test, type Page } from '@playwright/test';
import { FORM } from '../helpers/cv';
import { CV_LINES, pdf } from '../helpers/cv-fixtures';
import { latestEmail, otpFrom } from './helpers/mailpit';

// Needs the compose stack, a seeded question bank (`pnpm seed`) and AI_FAKE=1 (set by playwright.config.ts,
// which also gives Chromium a fake microphone). Each test signs up a new candidate and sits stages 1 and 2 first.
async function reachVoiceStage(page: Page, baseURL: string) {
  const headers = { origin: baseURL };
  const email = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@candidate.test`;
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  const login = await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } });
  expect(login.status()).toBe(200);
  const created = await page.request.post('/api/v1/applications', {
    headers: { ...headers, 'idempotency-key': `voice-${Date.now()}-${Math.random()}` },
    multipart: {
      jobSlug: 'shapla-field-counsellor',
      form: JSON.stringify({ ...FORM, experienceYears: 1, preferredLocale: 'en' }),
      cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: pdf([CV_LINES]) },
    },
  });
  expect(created.status()).toBe(201);

  await page.goto('/en/me/applications');
  const open = page.getByRole('link', { name: 'Open the assessment' });
  await expect(async () => {
    await page.reload();
    await expect(open).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await open.click();

  await page.getByRole('button', { name: 'Start this stage' }).first().click();
  const groups = page.getByRole('group');
  await expect(groups).toHaveCount(15);
  for (let i = 0; i < 15; i++) await groups.nth(i).getByRole('radio').first().check();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Submit this stage' }).click();

  await page.getByRole('button', { name: 'Start this stage' }).click();
  const boxes = page.getByRole('textbox', { name: 'Your answer' });
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).fill('I would listen first, then explain the product to the doctor.');
  await boxes.nth(1).fill('I would follow up politely and record the visit.');
  await boxes.nth(1).blur();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Submit this stage' }).click();

  await expect(page.getByRole('heading', { name: 'Online assessment' })).toBeVisible();
  await page.getByRole('button', { name: 'Start this stage' }).click();
  await expect(page.getByRole('button', { name: 'Allow microphone' })).toHaveCount(5);
}

/** Record about a second from the fake microphone and stop. */
async function record(page: Page, index: number) {
  const section = page.locator('section').nth(index);
  await section.getByRole('button', { name: 'Allow microphone' }).click();
  await section.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(1200);
  await section.getByRole('button', { name: 'Stop recording' }).click();
  return section;
}

test('candidate answers five voice questions and is invited to the viva', async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  await reachVoiceStage(page, baseURL!);
  for (let i = 0; i < 5; i++) {
    const section = await record(page, i);
    await section.getByRole('button', { name: 'Submit answer' }).click();
    await expect(section.getByText('Your answer has been received.')).toBeVisible({ timeout: 30_000 });
  }
  await page.getByRole('button', { name: 'Submit this stage' }).click();
  await expect(page.getByRole('heading', { name: 'Online assessment' })).toBeVisible();

  // Scoring runs in the background (AI_FAKE turns shadow mode off); the application then reaches the viva invitation.
  await page.goto('/en/me/applications');
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Moving forward').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 90_000 });
});

test('a blocked upload is kept and goes through after a reload without recording again', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(300_000);
  await reachVoiceStage(page, baseURL!);
  await page.route('**/responses/*/audio', (route) => route.abort());
  const section = await record(page, 0);
  await section.getByRole('button', { name: 'Submit answer' }).click();
  await expect(section.getByText(/The upload did not work/)).toBeVisible();

  await page.unroute('**/responses/*/audio');
  await page.reload();
  // The same recording comes back from the browser's storage: no microphone, no new take.
  const again = page.locator('section').nth(0);
  await expect(again.getByRole('button', { name: 'Submit answer' })).toBeVisible();
  await expect(again.getByRole('button', { name: 'Start recording' })).toHaveCount(0);
  await again.getByRole('button', { name: 'Submit answer' }).click();
  await expect(again.getByText('Your answer has been received.')).toBeVisible({ timeout: 30_000 });
});

test('a denied microphone shows help and a way to ask for a written alternative', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(300_000);
  await reachVoiceStage(page, baseURL!);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.reload();
  const section = page.locator('section').nth(0);
  await section.getByRole('button', { name: 'Allow microphone' }).click();
  await expect(section.getByText(/We cannot use your microphone/)).toBeVisible();
  await section.getByRole('button', { name: 'Ask for a written alternative' }).click();
  await expect(page.getByText(/request for a written alternative was sent/)).toBeVisible();
});
