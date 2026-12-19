import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { CHAIR, MEMBER, SECRETS, sql, staffSignIn, startViva, vivaCase } from './helpers/viva';

async function submitSheet(page: Page, url: string, rating: number) {
  await page.goto(url);
  for (const group of ['Knowledge', 'Communication', 'Problem solving', 'Role fit'])
    await page.getByRole('group', { name: group }).getByRole('radio').nth(rating).check({ force: true });
  await page.getByLabel('Comment', { exact: true }).fill('Clear answers.');
  await page.getByRole('button', { name: 'Submit score sheet' }).click();
  await expect(page.getByRole('heading', { name: 'Your submitted sheet' })).toBeVisible();
}

// E-04. Needs the compose stack, `pnpm seed` (staff secrets) and AI_FAKE=1; builds its own job and slots.
test('E2E-04 viva: candidate books, both panel members score, only the chair records the outcome', async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(240_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[CHAIR] || !secrets[MEMBER], 'panel users have no seeded secret (NOT VERIFIED)');
  const { applicationId } = await vivaCase(page, baseURL!, info, 'viva-flow', 20);
  const statusOf = async () =>
    (
      await sql<{ status: string }>(`SELECT status FROM pipeline.applications WHERE id = $1`, [applicationId])
    )[0]!.status;

  await page.goto(`/en/me/viva/${applicationId}`);
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.getByRole('heading', { name: 'Your booking' })).toBeVisible();
  expect(await statusOf()).toBe('viva_scheduled');
  const [booking] = await sql<{ id: string }>(
    `SELECT id FROM scheduling.bookings WHERE application_id = $1 AND status = 'active'`,
    [applicationId],
  );
  const url = `/en/staff/viva/${booking!.id}`;
  await startViva(booking!.id);

  const member = await staffSignIn(browser, baseURL!, MEMBER, secrets[MEMBER]!);
  await submitSheet(member, url, 3);
  // Not the chair: no outcome form, even with every sheet in later.
  await expect(member.getByRole('heading', { name: 'Record the outcome' })).toHaveCount(0);

  const chair = await staffSignIn(browser, baseURL!, CHAIR, secrets[CHAIR]!);
  await submitSheet(chair, url, 3);
  await chair.getByLabel('Outcome', { exact: true }).selectOption('selected');
  await chair.getByLabel('Reason for the outcome', { exact: true }).fill('Strong answers across the panel.');
  await chair.getByRole('button', { name: 'Record outcome' }).click();
  await expect.poll(statusOf, { timeout: 15_000 }).toBe('selected');

  await member.goto(url);
  await expect(member.getByRole('heading', { name: 'Record the outcome' })).toHaveCount(0);
  await expect(member.getByLabel('Outcome', { exact: true })).toHaveCount(0);

  // The candidate's application no longer asks for a viva time.
  await page.goto('/en/me/applications');
  await expect(page.getByRole('link', { name: 'Choose your viva time' })).toHaveCount(0);
});
