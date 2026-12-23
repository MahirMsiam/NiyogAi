import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { insertPublishedJob } from './helpers/fixtures';

test.beforeAll(async () => {
  await insertPublishedJob('e2e-mio', 'E2E Medical Information Officer', 'ই২ই মেডিক্যাল ইনফরমেশন অফিসার');
});

test('root redirects to the Bangla career page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/bn\/jobs$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
});

test('career page lists the job in Bangla and switches to English', async ({ page }) => {
  await page.goto('/bn/jobs');
  await expect(page).toHaveTitle('চলমান নিয়োগ বিজ্ঞপ্তি · নিয়োগ এআই');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('চলমান নিয়োগ বিজ্ঞপ্তি');
  await expect(page.getByText('ই২ই মেডিক্যাল ইনফরমেশন অফিসার')).toBeVisible();
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en\/jobs$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Open positions');
  await expect(page.getByText('E2E Medical Information Officer')).toBeVisible();
});

test('job detail explains the selection process and AI use', async ({ page }) => {
  await page.goto('/en/jobs/e2e-mio');
  await expect(page).toHaveTitle('E2E Medical Information Officer · Niyog AI');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('E2E Medical Information Officer');
  await expect(page.getByText(/AI scores Level 1 and Level 2/)).toBeVisible();
  await expect(page.getByText(/people decide at the viva/i)).toBeVisible();
  await expect(page.getByText(/human review/i)).toBeVisible();
});

test('switching language on a job stays on that job', async ({ page }) => {
  await page.goto('/en/jobs/e2e-mio');
  await page.getByRole('link', { name: 'বাংলা' }).click();
  await expect(page).toHaveURL(/\/bn\/jobs\/e2e-mio$/);
});

test('unknown job shows not found', async ({ page }) => {
  const res = await page.goto('/en/jobs/does-not-exist');
  expect(res?.status()).toBe(404);
  await expect(page).toHaveTitle('This position is not open · Niyog AI');
});

for (const path of ['/bn/jobs', '/en/jobs', '/en/jobs/e2e-mio']) {
  test(`no accessibility violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
}
