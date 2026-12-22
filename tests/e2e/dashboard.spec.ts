import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/axe';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

// E2E-ANL: the hiring dashboard on seeded data. Needs the compose stack and `pnpm seed`. A mapping cannot be deleted by
// the app, so each run adds a university with a name of its own.
const ADMIN = 'hr.admin@shapla.test';
const RECRUITER = 'hr.recruiter@shapla.test';
const SUB_PAGES = ['/staff/dashboard/overrides', '/staff/dashboard/groups'];

test.beforeEach(() => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(240_000);
});
const secret = (email: string) =>
  (JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>)[email]!;

async function fitsAndPassesAxe(page: Page, path: string) {
  for (const locale of ['bn', 'en']) {
    await page.goto(`/${locale}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoAxeViolations(page);
    const [scroll, inner] = await page.evaluate(() => [document.scrollingElement!.scrollWidth, innerWidth]);
    expect(scroll, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(inner);
  }
}

test('HR admin reads the dashboard, filters overrides and changes a mapping', async ({
  browser,
  baseURL,
}) => {
  const page = await staffSignIn(browser, baseURL!, ADMIN, secret(ADMIN));
  for (const path of ['/staff/dashboard', ...SUB_PAGES]) await fitsAndPassesAxe(page, path);

  await page.goto('/en/staff/dashboard');
  await expect(page.getByRole('region', { name: 'Hiring funnel' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fairness monitor' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'CV screening: comparison by Gender' })).toBeVisible();

  const picker = page.getByLabel('Position', { exact: true });
  const other = await picker.locator('option:not(:checked)').first().getAttribute('value');
  await picker.selectOption(other!);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(new RegExp(`jobId=${other}`));
  await expect(picker).toHaveValue(other!);

  // A job that has an override, so that a filter which hides everything cannot pass.
  const [job] = await sql<{ id: string }>(
    `SELECT a.job_posting_id AS id FROM pipeline.decisions d JOIN pipeline.applications a ON a.id = d.application_id
      WHERE d.is_override AND d.stage = 'screening' AND d.outcome = 'advance' LIMIT 1`,
  );
  expect(job, 'the seed has an override').toBeTruthy();
  await page.goto(`/en/staff/dashboard?jobId=${job!.id}`);
  await page.getByRole('link', { name: 'Override list' }).click();
  await expect(page.getByLabel('Position', { exact: true })).toHaveValue(job!.id);
  const rows = page.getByRole('region', { name: 'Overridden decisions' }).getByRole('row');
  await expect(rows.nth(1)).toContainText('CV screening');
  await page.getByLabel('Stage', { exact: true }).selectOption('screening');
  await page.getByLabel('Decision', { exact: true }).selectOption('advance');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/stage=screening&outcome=advance/);
  await expect(rows.nth(1)).toContainText('Advanced');
  await page.getByLabel('Decision', { exact: true }).selectOption('decline');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/outcome=decline/);
  await expect(rows.filter({ hasText: 'Advanced' })).toHaveCount(0);

  await page.goto('/en/staff/dashboard/groups');
  await page.getByRole('button', { name: 'Save university' }).click();
  await expect(page.getByLabel('University name', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  const name = `E2E University ${Date.now()}`;
  const universities = page.getByRole('region', { name: 'University types' });
  for (const type of ['Private', 'Public']) {
    await page.getByLabel('University name', { exact: true }).fill(name);
    await page.getByLabel('University type', { exact: true }).selectOption({ label: type });
    await page.getByRole('button', { name: 'Save university' }).click();
    await expect(universities.getByRole('row').filter({ hasText: name })).toContainText(type);
  }
  const audited = await sql<{ data: unknown }>(
    `SELECT l.data FROM trust.audit_log l JOIN trust.university_types u ON u.id::text = l.entity_id::text
      WHERE l.action = 'fairness.mapping_changed' AND u.name = $1 ORDER BY l.seq`,
    [name],
  );
  expect(audited.map((a) => a.data)).toEqual([
    { from: null, to: 'private' },
    { from: 'private', to: 'public' },
  ]);
});

test('a recruiter sees no fairness section and is refused on both sub-pages', async ({
  browser,
  baseURL,
}) => {
  const page = await staffSignIn(browser, baseURL!, RECRUITER, secret(RECRUITER));
  await fitsAndPassesAxe(page, '/staff/dashboard');
  await expect(page.getByRole('region', { name: 'Hiring funnel' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fairness monitor' })).toHaveCount(0);
  for (const name of ['Override list', 'Fairness groups'])
    await expect(page.getByRole('link', { name })).toHaveCount(0);
  for (const path of SUB_PAGES) {
    await page.goto(`/en${path}`);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Only an HR admin');
    await expect(page.getByRole('table')).toHaveCount(0);
  }
});
