import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import { Client } from 'pg';
import { eventually } from '../../helpers/eventually';
import { FORM } from '../../helpers/cv';
import { CV_LINES, pdf } from '../../helpers/cv-fixtures';
import { env, insertPublishedJob } from './fixtures';
import { jobConfig } from './job-config';
import { afterLastCode, latestEmail, otpFrom, SIGN_IN_CODE } from './mailpit';

export const SECRETS = '.seed-secrets.json';
export const CHAIR = 'panel1@shapla.test';
export const MEMBER = 'panel2@shapla.test';

export async function sql<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: env('DATABASE_MIGRATOR_URL') });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

/** Booking needs a future slot, scoring needs a started one: move the booked slot to an hour ago. */
export async function startViva(bookingId: string) {
  await sql(
    `UPDATE scheduling.viva_slots SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'
     WHERE id = (SELECT slot_id FROM scheduling.bookings WHERE id = $1)`,
    [bookingId],
  );
}

/**
 * Email code, then the authenticator code. A code is accepted once per 30 s step, so a repeat waits.
 * Workers run specs in parallel and several sign in as the same staff user: a new email code replaces the
 * previous one and the TOTP step is single-use per user, so the whole sign-in holds a per-email DB lock.
 */
export async function staffSignIn(
  browser: Browser,
  baseURL: string,
  email: string,
  secret: string,
): Promise<Page> {
  return withLock(`staff-sign-in:${email}`, () => signInLocked(browser, baseURL, email, secret));
}

/** Runs `fn` while holding a Postgres advisory lock shared by every worker; closing the connection releases it. */
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const lock = new Client({ connectionString: env('DATABASE_MIGRATOR_URL') });
  await lock.connect();
  try {
    await lock.query(`SELECT pg_advisory_lock(hashtext($1))`, [key]);
    return await fn();
  } finally {
    await lock.end();
  }
}

/** A `test` that runs one at a time across workers and projects: for specs that change rows they share. */
export const oneAtATime = (key: string) =>
  test.extend<{ turn: void }>({
    turn: [({}, run) => withLock(key, () => run()), { auto: true, timeout: 400_000 }], // longer than the 300 s a holder may take,
  });

/** The seeded employee signs in by email code (one inbox, so concurrent specs take turns). */
export async function employeeSignIn(page: Page, baseURL: string, email: string): Promise<void> {
  await withLock(`staff-sign-in:${email}`, async () => {
    await sql(`DELETE FROM identity.otp_sends WHERE email = $1`, [email]);
    const headers = { origin: baseURL };
    const since = await afterLastCode(email);
    await page.request.post('/api/auth/email-otp/send-verification-otp', {
      headers,
      data: { email, type: 'sign-in' },
    });
    const otp = otpFrom((await latestEmail(email, since, SIGN_IN_CODE)).text);
    expect(
      (await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } })).status(),
    ).toBe(200);
  });
}

async function signInLocked(browser: Browser, baseURL: string, email: string, secret: string): Promise<Page> {
  // Sign-in codes are capped at 5 per email per hour (a real control); repeated runs would hit it.
  await sql(`DELETE FROM identity.otp_sends WHERE email = $1`, [email]);
  const page = await (await browser.newContext({ baseURL })).newPage();
  const since = await afterLastCode(email);
  await page.goto('/en/staff/sign-in');
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page
    .getByLabel('6-digit code', { exact: true })
    .fill(otpFrom((await latestEmail(email, since, SIGN_IN_CODE)).text));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/en\/staff\/2fa$/);
  await submitTotp(page, email, secret);
  return page;
}

/** Submits the authenticator code on the 2fa page, never reusing a step the server has already accepted. */
export async function submitTotp(page: Page, email: string, secret: string): Promise<void> {
  const totp = new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 });
  for (let attempt = 0; attempt < 3; attempt++) {
    // The server accepts each step once per user, so never submit a step at or below the last one used.
    const [row] = await sql<{ step: string | null }>(
      `SELECT m.last_used_step AS step FROM identity.staff_mfa m JOIN identity."user" u ON u.id = m.user_id WHERE u.email = $1`,
      [email],
    );
    const step = Math.max(Math.floor(Date.now() / 30_000), row?.step == null ? 0 : Number(row.step) + 1);
    const wait = step * 30_000 - Date.now();
    if (wait > 0) await page.waitForTimeout(wait + 500);
    await page
      .getByLabel('Authenticator code', { exact: true })
      .fill(totp.generate({ timestamp: step * 30_000 }));
    await page.getByRole('button', { name: 'Confirm' }).click();
    try {
      await expect(page).not.toHaveURL(/\/staff\/2fa$/, { timeout: 5000 });
      return;
    } catch {
      // loop: re-read the last used step
    }
  }
  throw new Error('TOTP was not accepted');
}

/**
 * Own job, a candidate who applies for real and is then moved to viva_invited (assessment is out of scope
 * here), and two free slots for the seeded panel users. `daysAhead` keeps specs from sharing a time.
 */
export async function vivaCase(page: Page, baseURL: string, info: TestInfo, tag: string, daysAhead: number) {
  const slug = `e2e-${tag}-${info.project.name}`;
  await insertPublishedJob(slug, 'E2E Viva', 'ই২ই ভাইভা', jobConfig({ advanceMin: 90, declineBelow: 50 }));
  const [job] = await sql<{ id: string }>(`SELECT id FROM jobs.job_postings WHERE slug = $1`, [slug]);
  const users = await sql<{ id: string; email: string }>(
    `SELECT id, email FROM identity."user" WHERE email = ANY($1)`,
    [[CHAIR, MEMBER]],
  );
  const idOf = (email: string) => users.find((u) => u.email === email)!.id;

  const email = `${tag}-${info.project.name}-${Date.now()}@candidate.test`;
  const headers = { origin: baseURL };
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since, SIGN_IN_CODE)).text);
  expect(
    (await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } })).status(),
  ).toBe(200);
  const created = await page.request.post('/api/v1/applications', {
    headers: { ...headers, 'idempotency-key': `${tag}-${email}` },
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

  const day = 24 * 3600_000;
  const base = Date.now() + daysAhead * day + (info.project.name === 'mobile' ? 0 : 2 * day);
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
  return { applicationId, email };
}
