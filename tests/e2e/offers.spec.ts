import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import { countEmails, selectedCase } from './helpers/offers';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

const RECRUITER = 'hr.recruiter@shapla.test';
const ADMIN = 'hr.admin@shapla.test';
const WELCOME = /Welcome aboard|স্বাগতম/;
const TYPED_NAME = 'Rahim Uddin'; // the name in the shared application form (tests/helpers/cv.ts)

// E2E-05. Needs the compose stack, `pnpm seed` (staff secrets) and AI_FAKE=1; builds its own job (band 28000-35000).
for (const [locale, m] of [
  ['en', en],
  ['bn', bn],
] as const) {
  test(`E2E-05 offer (${locale}): drafted, approved by another admin, accepted by the candidate`, async ({
    page,
    browser,
    baseURL,
  }, info) => {
    test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
    test.setTimeout(300_000);
    const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
    test.skip(!secrets[RECRUITER] || !secrets[ADMIN], 'HR users have no seeded secret (NOT VERIFIED)');

    const { applicationId, candidateEmail } = await selectedCase(page, baseURL!, info, `offer-${locale}`);
    const offerOf = async () =>
      (
        await sql<{ id: string; status: string }>(
          `SELECT id, status FROM onboarding.offers WHERE application_id = $1`,
          [applicationId],
        )
      )[0];

    // The recruiter drafts. A salary above the band is refused and stores nothing.
    const recruiter = await staffSignIn(browser, baseURL!, RECRUITER, secrets[RECRUITER]!);
    await recruiter.goto(`/${locale}/staff/offers`);
    const fill = async (salary: string) => {
      await recruiter.getByLabel(m.staff.offers.candidate, { exact: true }).selectOption(applicationId);
      await recruiter.getByLabel(m.staff.offers.salary, { exact: true }).fill(salary);
      await recruiter.getByLabel(m.staff.offers.joiningDate, { exact: true }).fill('2027-03-01');
      await recruiter.getByLabel(m.staff.offers.location, { exact: true }).fill('Dhaka head office');
      await recruiter.getByLabel(m.staff.offers.managerName, { exact: true }).fill('Karim Hasan');
      await recruiter
        .getByLabel(m.staff.offers.managerEmail, { exact: true })
        .fill('karim.hasan@shapla.test');
      await recruiter.getByRole('button', { name: m.staff.offers.create }).click();
    };
    // The option label starts with the candidate code, which names this offer's buttons on the admin page.
    const label = await recruiter.locator(`#applicationId option[value="${applicationId}"]`).textContent();
    const code = label!.split(' ')[0]!;
    await fill('99999');
    await expect(recruiter.getByText(m.staff.offers.errorValidation)).toBeVisible();
    expect(await offerOf()).toBeUndefined();

    await fill('30000');
    await expect(recruiter.getByText(m.staff.offers.created)).toBeVisible();
    const drafted = await offerOf();
    expect(drafted?.status).toBe('draft');

    // The drafter has no approve action, and the API refuses her too.
    await recruiter.reload();
    await expect(
      recruiter.getByRole('button', { name: new RegExp(`^${m.staff.offers.approve}`) }),
    ).toHaveCount(0);
    const denied = await recruiter.request.post(`/api/v1/staff/offers/${drafted!.id}/approve`, {
      data: {},
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(denied.status()).toBe(403);
    expect((await offerOf())?.status).toBe('draft');

    // A different administrator approves.
    const admin = await staffSignIn(browser, baseURL!, ADMIN, secrets[ADMIN]!);
    await admin.goto(`/${locale}/staff/offers`);
    await admin.getByRole('button', { name: `${m.staff.offers.approve} ${code}` }).click();
    await expect.poll(async () => (await offerOf())?.status, { timeout: 15_000 }).toBe('approved');

    // The candidate opens it from the application list; a wrong name is refused, the right one accepts.
    await page.goto(`/${locale}/me/applications`);
    await page.getByRole('link', { name: m.me.openOffer }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/me/offers/${drafted!.id}$`));
    await page.getByLabel(m.offers.nameLabel).fill('Somebody Else');
    await page.getByRole('button', { name: m.offers.accept }).click();
    await expect(page.getByText(m.offers.errorName)).toBeVisible();
    expect((await offerOf())?.status).toBe('approved');
    await page.getByLabel(m.offers.nameLabel).fill(TYPED_NAME);
    await page.getByRole('button', { name: m.offers.accept }).click();
    await expect(page.getByText(m.offers.status.accepted, { exact: true })).toBeVisible();

    // Database: accepted, hired, exactly one employee at the position's access level.
    expect((await offerOf())?.status).toBe('accepted');
    const [app] = await sql<{ status: string }>(`SELECT status FROM pipeline.applications WHERE id = $1`, [
      applicationId,
    ]);
    expect(app!.status).toBe('hired');
    const staff = await sql<{ access_level: number; want: number; user_id: string }>(
      `SELECT e.access_level, e.user_id, p.access_level AS want
         FROM onboarding.employees e
         JOIN pipeline.applications a ON a.id = e.application_id
         JOIN jobs.job_postings j ON j.id = a.job_posting_id
         JOIN jobs.positions p ON p.id = j.position_id
        WHERE e.application_id = $1`,
      [applicationId],
    );
    expect(staff).toHaveLength(1);
    expect(staff[0]!.access_level).toBe(staff[0]!.want);
    // The identity handler runs in the background and lags behind the acceptance.
    await expect
      .poll(
        async () =>
          (
            await sql<{ role: string }>(`SELECT role FROM identity."user" WHERE id = $1`, [staff[0]!.user_id])
          )[0]?.role,
        { timeout: 30_000 },
      )
      .toBe('employee');
    await expect.poll(() => countEmails(candidateEmail, WELCOME), { timeout: 30_000 }).toBe(1);
    await page.waitForTimeout(3000);
    expect(await countEmails(candidateEmail, WELCOME)).toBe(1);

    // Reload: accepted state, no form.
    await page.reload();
    await expect(page.getByText(m.offers.status.accepted, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: m.offers.accept })).toHaveCount(0);
    await expect(page.getByLabel(m.offers.nameLabel)).toHaveCount(0);

    // Another candidate cannot open this offer.
    const other = await (await browser.newContext({ baseURL })).newPage();
    await selectedCase(other, baseURL!, info, `offer-other-${locale}`);
    await other.goto(`/${locale}/me/offers/${drafted!.id}`);
    await expect(other.getByText(m.offers.noAccess)).toBeVisible();
    await expect(other.locator('.offer-letter')).toHaveCount(0);
  });
}
