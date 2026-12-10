import { expect, test } from '@playwright/test';
import { CV_LINES, pdf } from '../helpers/cv-fixtures';
import { expectNoAxeViolations } from './helpers/axe';
import { insertPublishedJob } from './helpers/fixtures';
import { jobConfig } from './helpers/job-config';
import { emailWithSubject, latestEmail, otpFrom } from './helpers/mailpit';

// E2E-01. Needs the compose stack and AI_FAKE=1 (set by playwright.config.ts for the dev server it starts).
test('candidate signs in with an email code, applies, and sees "Moving forward"', async ({ page }, info) => {
  test.setTimeout(120_000); // the first request compiles pages in dev
  const slug = `e2e-ui-apply-${info.project.name}`;
  await insertPublishedJob(slug, 'E2E UI Apply', 'ই২ই ইউআই', jobConfig());
  const email = `ui-${info.project.name}-${Date.now()}@candidate.test`;
  const since = new Date(Date.now() - 1000);

  // Applying while signed out sends the candidate to sign-in and then back.
  await page.goto(`/en/apply/${slug}`);
  await expect(page).toHaveURL(/\/en\/sign-in\?next=/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  const code = otpFrom((await latestEmail(email, since)).text);
  await page.getByLabel('6-digit code', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(new RegExp(`/en/apply/${slug}$`));
  await expect(
    page.getByText('Demo with fictional data. Do not enter real personal information.'),
  ).toBeVisible();

  // Submitting an empty form lists every problem and keeps focus on the summary.
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Please fix these before submitting' }),
  ).toBeFocused();
  await expectNoAxeViolations(page);

  await page.getByLabel('Full name', { exact: true }).fill('Rahim Uddin');
  await page.getByLabel('Mobile number', { exact: true }).fill('01712345678');
  await page.getByLabel('District', { exact: true }).selectOption('Bogura');
  await page.getByLabel('Highest education', { exact: true }).selectOption('bachelor');
  await page.getByLabel('Subject', { exact: true }).fill('Pharmacy');
  await page.getByLabel('University or institution', { exact: true }).fill('Test University');
  await page.getByLabel('Year of passing', { exact: true }).fill('2024');
  await page.getByLabel('Years of experience', { exact: true }).fill('2');
  await page.getByLabel('CV file', { exact: true }).setInputFiles({
    name: 'strong.pdf',
    mimeType: 'application/pdf',
    buffer: pdf([CV_LINES]),
  });
  await page.getByLabel(/I agree that Niyog AI may process/).check();
  await expectNoAxeViolations(page);
  await page.getByRole('button', { name: 'Submit application' }).click();

  await expect(page).toHaveURL(/\/en\/me\/applications$/);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Moving forward')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  await expectNoAxeViolations(page);

  // The same page in Bangla (the default language).
  await page.goto('/bn/me/applications');
  await expect(page.getByText('পরবর্তী ধাপে যাচ্ছেন').first()).toBeVisible();
  await expectNoAxeViolations(page);

  await emailWithSubject(email, since, /You’re moving forward|You're moving forward|পরবর্তী ধাপে যাচ্ছেন/);
});
