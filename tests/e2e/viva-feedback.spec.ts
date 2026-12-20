import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/axe';
import { emailWithSubject } from './helpers/mailpit';
import { CHAIR, MEMBER, SECRETS, sql, staffSignIn, startViva, vivaCase } from './helpers/viva';

const HR = 'hr.admin@shapla.test';
const SENTINEL = 'SENTINEL-COMMENT-9f3';

async function submitSheet(page: Page, url: string) {
  await page.goto(url);
  for (const group of ['Knowledge', 'Communication', 'Problem solving', 'Role fit'])
    await page.getByRole('group', { name: group }).getByRole('radio').nth(2).check({ force: true });
  await page.getByLabel('Comment', { exact: true }).fill(SENTINEL);
  await page.getByRole('button', { name: 'Submit score sheet' }).click();
  await expect(page.getByRole('heading', { name: 'Your submitted sheet' })).toBeVisible();
}

// E-FBK-05. Needs the compose stack, `pnpm seed` (staff secrets) and AI_FAKE=1; builds its own job and slots.
test('E2E-FBK-05 not_selected report: HR releases a draft and only then the candidate sees it', async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(300_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(
    !secrets[CHAIR] || !secrets[MEMBER] || !secrets[HR],
    'staff users have no seeded secret (NOT VERIFIED)',
  );
  const { applicationId, email } = await vivaCase(page, baseURL!, info, 'viva-fbk', 24);
  const since = new Date(Date.now() - 1000);

  await page.goto(`/en/me/viva/${applicationId}`);
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.getByRole('heading', { name: 'Your booking' })).toBeVisible();
  const [booking] = await sql<{ id: string }>(
    `SELECT id FROM scheduling.bookings WHERE application_id = $1 AND status = 'active'`,
    [applicationId],
  );
  const url = `/en/staff/viva/${booking!.id}`;
  await startViva(booking!.id);

  const member = await staffSignIn(browser, baseURL!, MEMBER, secrets[MEMBER]!);
  await submitSheet(member, url);
  const chair = await staffSignIn(browser, baseURL!, CHAIR, secrets[CHAIR]!);
  await submitSheet(chair, url);
  await chair.getByLabel('Outcome', { exact: true }).selectOption('not_selected');
  await chair.getByLabel('Reason for the outcome', { exact: true }).fill('Not enough depth in the answers.');
  await chair.getByRole('button', { name: 'Record outcome' }).click();

  const drafts = () =>
    sql<{ status: string }>(`SELECT status FROM scheduling.viva_feedback WHERE application_id = $1`, [
      applicationId,
    ]);
  await expect
    .poll(async () => (await drafts()).map((r) => r.status), { timeout: 30_000 })
    .toEqual(['draft']);

  // A draft is invisible to the candidate.
  const feedback = `/en/me/feedback/${applicationId}`;
  expect((await page.goto(feedback))!.status()).toBe(404);

  // The chair has the panel role, not HR: no list, no Release button.
  await chair.goto('/en/staff/viva-feedback');
  await expect(chair.getByText('Only HR can open this page.')).toBeVisible();
  await expect(chair.getByRole('button', { name: /Release/ })).toHaveCount(0);

  const hr = await staffSignIn(browser, baseURL!, HR, secrets[HR]!);
  await hr.goto('/en/staff/viva-feedback');
  await expect(hr.getByRole('heading', { name: 'Viva feedback to release' })).toBeVisible();
  await expect(hr.getByText(SENTINEL)).toHaveCount(0);
  // Same code HR sees in the list (the module's candidateCode), so seeded drafts are never clicked by mistake.
  const code = 'C-' + createHash('sha256').update(applicationId).digest('hex').slice(0, 4).toUpperCase();
  await hr.getByRole('button', { name: `Release feedback for ${code}` }).click();
  await expect
    .poll(async () => (await drafts()).map((r) => r.status), { timeout: 15_000 })
    .toEqual(['released']);

  for (const locale of ['en', 'bn']) {
    await page.goto(`/${locale}/me/feedback/${applicationId}`);
    await expect(page.getByRole('listitem').filter({ hasText: /\S/ })).not.toHaveCount(0);
    await expectNoAxeViolations(page);
  }
  await page.goto(feedback);
  await expect(page.getByRole('heading', { name: 'Feedback on your viva' })).toBeVisible();
  await expect(
    page
      .getByRole('listitem')
      .filter({ hasText: /Knowledge|Communication|Problem solving|Fit with the role/ }),
  ).toHaveCount(4);
  await expect(page.getByText(SENTINEL)).toHaveCount(0);
  await emailWithSubject(email, since, /Your feedback is ready|আপনার ফিডব্যাক প্রস্তুত/);
});
