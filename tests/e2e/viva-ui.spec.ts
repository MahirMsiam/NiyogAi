import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/axe';
import { CHAIR, MEMBER, SECRETS, sql, staffSignIn, startViva, vivaCase } from './helpers/viva';

// Needs the compose stack, `pnpm seed` (staff secrets) and AI_FAKE=1. It builds its own job, application,
// slot and booking, so it does not depend on the viva seed data.
test('viva pages: axe in both locales, blind sheets, and the outcome form only for the chair', async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(240_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[CHAIR] || !secrets[MEMBER], 'panel users have no seeded secret (NOT VERIFIED)');

  const { applicationId } = await vivaCase(page, baseURL!, info, 'viva-ui', 10);

  // Candidate: both locales, then book.
  await page.goto(`/en/me/viva/${applicationId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Your viva' })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.goto(`/bn/me/viva/${applicationId}`);
  await expectNoAxeViolations(page);
  await page.goto(`/en/me/viva/${applicationId}`);
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.getByRole('heading', { name: 'Your booking' })).toBeVisible();
  await expectNoAxeViolations(page);

  const [booking] = await sql<{ id: string }>(
    `SELECT id FROM scheduling.bookings WHERE application_id = $1 AND status = 'active'`,
    [applicationId],
  );
  const url = `/en/staff/viva/${booking!.id}`;

  // A panel member who is not the chair: blind until they submit, and never an outcome form.
  const member = await staffSignIn(browser, baseURL!, MEMBER, secrets[MEMBER]!);
  await member.goto('/en/staff/viva');
  await expectNoAxeViolations(member);
  await member.goto('/bn/staff/viva');
  await expectNoAxeViolations(member);
  await member.goto(url);
  await expect(member.getByRole('heading', { level: 1, name: /Viva for C-/ })).toBeVisible();
  // Before the start time there is no sheet to fill in.
  await expect(member.getByText('This viva has not started yet.')).toBeVisible();
  await expect(member.getByRole('button', { name: 'Submit score sheet' })).toHaveCount(0);
  await startViva(booking!.id);
  await member.goto(url);
  await expect(member.getByText("Other members' scores appear after you submit yours.")).toBeVisible();
  await expect(member.getByRole('heading', { name: 'Record the outcome' })).toHaveCount(0);
  await expectNoAxeViolations(member);
  await member.goto(`/bn/staff/viva/${booking!.id}`);
  await expectNoAxeViolations(member);
  await member.goto(url);
  for (const group of ['Knowledge', 'Communication', 'Problem solving', 'Role fit'])
    await member.getByRole('group', { name: group }).getByRole('radio').nth(3).check({ force: true });
  await member.getByLabel('Comment', { exact: true }).fill('Clear answers.');
  await member.getByRole('button', { name: 'Submit score sheet' }).click();
  await expect(member.getByRole('heading', { name: 'Your submitted sheet' })).toBeVisible();
  await expect(member.getByText("Other members' scores appear after you submit yours.")).toHaveCount(0);

  // The chair: the outcome select appears only once every sheet is in, i.e. after the chair submits too.
  const chair = await staffSignIn(browser, baseURL!, CHAIR, secrets[CHAIR]!);
  await chair.goto(url);
  await expect(
    chair.getByText('The outcome can be recorded when every panel member has submitted'),
  ).toBeVisible();
  await expect(chair.getByLabel('Outcome', { exact: true })).toHaveCount(0);
  for (const group of ['Knowledge', 'Communication', 'Problem solving', 'Role fit'])
    await chair.getByRole('group', { name: group }).getByRole('radio').nth(2).check({ force: true });
  await chair.getByRole('button', { name: 'Submit score sheet' }).click();
  await expect(chair.getByRole('heading', { name: 'Your submitted sheet' })).toBeVisible();
  await expect(chair.getByLabel('Outcome', { exact: true })).toBeVisible();
  await expectNoAxeViolations(chair);

  // Every sheet is in, and the non-chair member still gets no outcome form.
  await member.goto(url);
  await expect(member.getByRole('heading', { name: "Other members' sheets" })).toBeVisible();
  await expect(member.getByRole('heading', { name: 'Record the outcome' })).toHaveCount(0);
  await expect(member.getByLabel('Outcome', { exact: true })).toHaveCount(0);
});
