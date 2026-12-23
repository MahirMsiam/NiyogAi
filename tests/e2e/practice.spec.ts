import { expect, test, type Page } from '@playwright/test';
import { latestEmail, otpFrom } from './helpers/mailpit';

// Needs the compose stack, a seeded practice bank (`pnpm seed` also resets the daily practice counters),
// AI_FAKE=1 (fake speech-to-text and fake feedback; playwright.config.ts also gives Chromium a fake
// microphone). Each test signs in as a new candidate, so the per-user cap starts at zero. The global cap
// (PRACTICE_GLOBAL_DAILY, default 8) must leave room for 3 starts per run.
async function signIn(page: Page, baseURL: string) {
  const headers = { origin: baseURL };
  const email = `practice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@candidate.test`;
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  const login = await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } });
  expect(login.status()).toBe(200);
}

async function answerOne(page: Page) {
  await page.getByRole('button', { name: 'Allow microphone' }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Submit answer' }).click();
}

test('candidate practises three answers, reads the feedback, and the third start of the day is refused', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signIn(page, baseURL!);
  await page.goto('/en/practice');
  await expect(page.getByRole('heading', { name: 'Practice interview' })).toBeVisible();
  await expect(page.getByText('Do not say your name', { exact: false })).toBeVisible();

  await page.getByRole('button', { name: 'Start practising' }).click();
  for (let n = 1; n <= 3; n++) {
    await expect(page.getByText(`Question ${n} of 3`)).toBeVisible({ timeout: 30_000 });
    if (n === 2) {
      // The browser is told speech-to-text is busy (the server never sees this answer). A reload then returns
      // to the same question and costs no second start.
      await page.route(
        '**/api/v1/practice/sessions/*/answers',
        (route) => route.fulfill({ json: { status: 'busy' } }),
        { times: 1 },
      );
      await answerOne(page);
      await expect(page.getByText('The speech service is busy right now.', { exact: false })).toBeVisible({
        timeout: 30_000,
      });
      await page.reload();
      await expect(page.getByText('Question 2 of 3')).toBeVisible({ timeout: 30_000 });
    }
    await answerOne(page);
  }
  await expect(page.getByRole('heading', { name: 'Your feedback' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('You stayed on the question.')).toBeVisible();
  await expect(page.getByText('Gave an example: 2 out of 4')).toBeVisible();

  // Second start is allowed; the third is not.
  await page.getByRole('button', { name: 'Practise again' }).click();
  await page.getByRole('button', { name: 'Start practising' }).click();
  await expect(page.getByText('Question 1 of 3')).toBeVisible({ timeout: 30_000 });
  await page.goto('/en/practice');
  await page.getByRole('button', { name: 'Start practising' }).click();
  await expect(page.getByText('Please try again tomorrow.', { exact: false })).toBeVisible({
    timeout: 30_000,
  });
});

test('the page renders in Bangla without sideways scrolling on a phone', async ({ page, baseURL }) => {
  await signIn(page, baseURL!);
  await page.goto('/bn/practice');
  await expect(page.getByRole('heading', { name: 'অনুশীলন সাক্ষাৎকার' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});
