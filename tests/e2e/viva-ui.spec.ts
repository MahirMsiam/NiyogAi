import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import { Client } from 'pg';
import { eventually } from '../helpers/eventually';
import { FORM } from '../helpers/cv';
import { CV_LINES, pdf } from '../helpers/cv-fixtures';
import { expectNoAxeViolations } from './helpers/axe';
import { env, insertPublishedJob } from './helpers/fixtures';
import { jobConfig } from './helpers/job-config';
import { latestEmail, otpFrom } from './helpers/mailpit';

const SECRETS = '.seed-secrets.json';
const CHAIR = 'panel1@shapla.test';
const MEMBER = 'panel2@shapla.test';

async function sql<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: env('DATABASE_MIGRATOR_URL') });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

/** Email code, then the authenticator code. A code is accepted once per 30 s step, so a repeat waits. */
async function staffSignIn(browser: Browser, baseURL: string, email: string, secret: string): Promise<Page> {
  const page = await (await browser.newContext({ baseURL })).newPage();
  const since = new Date(Date.now() - 1000);
  await page.goto('/en/staff/sign-in');
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page
    .getByLabel('6-digit code', { exact: true })
    .fill(otpFrom((await latestEmail(email, since)).text));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/en\/staff\/2fa$/);
  const totp = new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 });
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByLabel('Authenticator code', { exact: true }).fill(totp.generate());
    await page.getByRole('button', { name: 'Confirm' }).click();
    try {
      await expect(page).not.toHaveURL(/\/staff\/2fa$/, { timeout: 5000 });
      return page;
    } catch {
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  throw new Error('TOTP was not accepted');
}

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

  const slug = `e2e-viva-ui-${info.project.name}`;
  await insertPublishedJob(slug, 'E2E Viva UI', 'ই২ই ভাইভা', jobConfig({ advanceMin: 90, declineBelow: 50 }));
  const [job] = await sql<{ id: string }>(`SELECT id FROM jobs.job_postings WHERE slug = $1`, [slug]);
  const users = await sql<{ id: string; email: string }>(
    `SELECT id, email FROM identity."user" WHERE email = ANY($1)`,
    [[CHAIR, MEMBER]],
  );
  const idOf = (email: string) => users.find((u) => u.email === email)!.id;

  // Candidate applies for real, then the application is moved to viva_invited (assessment is out of scope here).
  const email = `viva-ui-${info.project.name}-${Date.now()}@candidate.test`;
  const headers = { origin: baseURL! };
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  expect(
    (await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } })).status(),
  ).toBe(200);
  const created = await page.request.post('/api/v1/applications', {
    headers: { ...headers, 'idempotency-key': `viva-ui-${email}` },
    multipart: {
      jobSlug: slug,
      form: JSON.stringify(FORM),
      cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: pdf([[...CV_LINES, 'FAKE-RATING: 3']]) },
    },
  });
  expect(created.status()).toBe(201);
  const { applicationId } = (await created.json()) as { applicationId: string };
  await eventually(async () => {
    const [a] = await sql<{ status: string }>(`SELECT status FROM pipeline.applications WHERE id = $1`, [
      applicationId,
    ]);
    expect(a?.status).toBe('screen_review');
  }, 45_000);
  await sql(`UPDATE pipeline.applications SET status = 'viva_invited' WHERE id = $1`, [applicationId]);

  // Two free slots well ahead, so the 24 h reschedule rule and the booking window do not interfere.
  const day = 24 * 3600_000;
  const base = Date.now() + 10 * day + (info.project.name === 'mobile' ? 0 : 2 * day);
  for (const [i, offset] of [0, 3600_000 * 2].entries())
    await sql(
      `INSERT INTO scheduling.viva_slots(job_posting_id, starts_at, ends_at, location, room, panel_user_ids, chair_user_id, created_by)
       VALUES ($1, $2, $3, 'Head office', $4, $5, $6, $6)`,
      [
        job!.id,
        new Date(base + offset),
        new Date(base + offset + 3600_000),
        `R${i + 1}`,
        [idOf(CHAIR), idOf(MEMBER)],
        idOf(CHAIR),
      ],
    );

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
