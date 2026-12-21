import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import { expectNoAxeViolations } from './helpers/axe';
import { latestEmail, otpFrom, SIGN_IN_CODE } from './helpers/mailpit';
import { selectedCase } from './helpers/offers';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

// E2E-AST. Needs the compose stack with a worker, `pnpm seed` (20 published knowledge documents, seeded candidates,
// staff secrets), Mailpit and AI_FAKE=1 (the fake model cites the first source it is given). Run on the mobile
// project. Public messages are keyed by the proxy's `unknown` address here, which dev and test allow.
// NOT VERIFIED until it is run against the stack.
const RECRUITER = 'hr.recruiter@shapla.test';
const ADMIN = 'hr.admin@shapla.test';
const TYPED_NAME = 'Rahim Uddin'; // the name in the shared application form (tests/helpers/cv.ts)
const LOCALES = [
  ['bn', bn],
  ['en', en],
] as const;
// A public document ("How to apply") and a level 2 one ("Leave policy"), asked in each language.
const PUBLIC_Q = {
  en: 'How do I apply for an open job and upload my CV as a PDF?',
  bn: 'পিডিএফ আকারে সিভি আপলোড করে কীভাবে আবেদন করব?',
};
const PUBLIC_TITLE = { en: 'How to apply', bn: 'কীভাবে আবেদন করবেন' };
const LEAVE_Q = {
  en: 'Does unused casual leave carry over to next year?',
  bn: 'ব্যবহার না হওয়া নৈমিত্তিক ছুটি কি পরের বছরে যায়?',
};
const LEAVE_TITLE = { en: 'Leave policy', bn: 'ছুটির নীতি' };

// Chat counters only: practice.spec.ts counts practice starts in the same table while this runs in parallel.
const resetCaps = () => sql(`DELETE FROM assistant.usage_counters WHERE kind = 'chat'`);

/** Types a question, sends it and waits for the next assistant reply; returns that reply's element. */
async function ask(page: Page, m: typeof en, question: string) {
  const replies = page.locator('[data-role="assistant"]');
  const before = await replies.count();
  await page.getByLabel(m.assistant.inputLabel).fill(question);
  await page.getByRole('button', { name: m.assistant.send }).click();
  await expect(replies).toHaveCount(before + 1);
  return replies.last();
}

test('E2E-AST public: a question on the career page gets a cited answer (bn then en)', async ({ page }) => {
  await resetCaps();
  for (const [locale, m] of LOCALES) {
    await page.goto(`/${locale}/jobs`);
    await expect(page.getByRole('heading', { level: 2, name: m.assistant.title })).toBeVisible();
    await expect(page.getByText(m.assistant.privacy)).toBeVisible();
    const reply = await ask(page, m, PUBLIC_Q[locale]);
    await expect(reply).toContainText(m.assistant.sources);
    await expect(reply.getByRole('listitem').first()).toHaveText(PUBLIC_TITLE[locale]);
    await expect(reply.getByRole('link')).toHaveCount(0);
    await expectNoAxeViolations(page);
  }
});

test('E2E-AST public: the 11th message from one address shows the friendly cap message (bn then en)', async ({
  page,
}) => {
  for (const [locale, m] of LOCALES) {
    await resetCaps();
    await page.goto(`/${locale}/jobs`);
    for (let i = 0; i < 10; i++) {
      const reply = await ask(page, m, PUBLIC_Q[locale]);
      await expect(reply).not.toContainText(m.assistant.reply.overCap.split('{email}')[0]!);
    }
    const eleventh = await ask(page, m, PUBLIC_Q[locale]);
    await expect(eleventh).toContainText(m.assistant.reply.overCap.split('{email}')[0]!.trim());
    await expect(eleventh.getByRole('list')).toHaveCount(0); // no sources on a refusal
  }
});

test('E2E-AST candidate: "what is my status?" shows the signed-in candidate their own application (bn then en)', async ({
  page,
  baseURL,
}) => {
  await resetCaps();
  const [row] = await sql<{ email: string; title_en: string; title_bn: string }>(
    `SELECT u.email, j.title_en, j.title_bn FROM pipeline.applications a
       JOIN pipeline.candidates c ON c.id = a.candidate_id
       JOIN identity."user" u ON u.id = c.user_id
       JOIN jobs.job_postings j ON j.id = a.job_posting_id
      WHERE u.role = 'candidate' AND u.email LIKE '%.test' LIMIT 1`,
  );
  test.skip(!row, 'no seeded candidate with an application (NOT VERIFIED)');
  await sql(`DELETE FROM identity.otp_sends WHERE email = $1`, [row!.email]);
  const headers = { origin: baseURL! };
  const since = new Date(Date.now() - 1000);
  await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email: row!.email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(row!.email, since, SIGN_IN_CODE)).text);
  expect(
    (
      await page.request.post('/api/auth/sign-in/email-otp', { headers, data: { email: row!.email, otp } })
    ).status(),
  ).toBe(200);

  for (const [locale, m] of LOCALES) {
    // The assistant answers in the signed-in account's own locale, which the seed picks at random.
    await sql(`UPDATE identity."user" SET locale = $1 WHERE email = $2`, [locale, row!.email]);
    await page.goto(`/${locale}/me/applications`);
    const reply = await ask(page, m, locale === 'bn' ? 'আমার আবেদনের অবস্থা কী?' : "What's my status?");
    const source = reply.getByRole('listitem').first();
    await expect(source).toContainText(m.assistant.statusSource);
    await expect(source).toContainText(locale === 'bn' ? row!.title_bn : row!.title_en);
    await expectNoAxeViolations(page);
  }
});

for (const [locale, m] of LOCALES) {
  test(`E2E-AST employee (${locale}): after the offer is accepted and the event delivered, level 2 text is answerable`, async ({
    page,
    browser,
    baseURL,
  }, info) => {
    test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
    test.setTimeout(300_000);
    const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
    test.skip(!secrets[RECRUITER] || !secrets[ADMIN], 'HR users have no seeded secret (NOT VERIFIED)');
    await resetCaps();
    const { applicationId } = await selectedCase(page, baseURL!, info, `ast-${locale}`);

    // As a candidate (level 1) the leave policy (level 2) is out of reach: the answer can only cite the status.
    await page.goto(`/${locale}/me/applications`);
    const before = await ask(page, m, LEAVE_Q[locale]);
    await expect(before).not.toContainText(LEAVE_TITLE[locale]);

    // The offer: drafted by the recruiter, approved by another admin, accepted by the candidate (all through the API).
    const key = () => ({ 'idempotency-key': crypto.randomUUID(), origin: baseURL! });
    const recruiter = await staffSignIn(browser, baseURL!, RECRUITER, secrets[RECRUITER]!);
    const drafted = await recruiter.request.post('/api/v1/staff/offers', {
      headers: key(),
      data: {
        applicationId,
        salary: 30000,
        joiningDate: '2027-03-01',
        location: 'Dhaka head office',
        reportingManagerName: 'Karim Hasan',
        reportingManagerEmail: 'karim.hasan@shapla.test',
      },
    });
    expect(drafted.status()).toBe(201);
    const { id: offerId, version } = (await drafted.json()) as { id: string; version: number };
    const admin = await staffSignIn(browser, baseURL!, ADMIN, secrets[ADMIN]!);
    expect(
      (
        await admin.request.post(`/api/v1/staff/offers/${offerId}/approve`, {
          headers: key(),
          data: { expectedVersion: version },
        })
      ).status(),
    ).toBe(200);
    const accepted = await page.request.post(`/api/v1/offers/${offerId}/accept`, {
      headers: key(),
      data: { fullName: TYPED_NAME },
    });
    expect(accepted.status()).toBe(200);

    // The identity handler runs in the background, after the acceptance has committed.
    await expect
      .poll(
        async () =>
          (
            await sql<{ role: string }>(
              `SELECT u.role FROM identity."user" u
                 JOIN onboarding.employees e ON e.user_id = u.id WHERE e.application_id = $1`,
              [applicationId],
            )
          )[0]?.role,
        { timeout: 30_000 },
      )
      .toBe('employee');

    // The same question now reaches the level 2 document.
    await page.goto(`/${locale}/me/onboarding`);
    const after = await ask(page, m, LEAVE_Q[locale]);
    await expect(after.getByRole('listitem').first()).toHaveText(LEAVE_TITLE[locale]);
    await expectNoAxeViolations(page);
  });
}
