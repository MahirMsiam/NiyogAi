import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import en from '../../messages/en.json';
import { expectNoAxeViolations } from './helpers/axe';
import { SECRETS, sql, staffSignIn } from './helpers/viva';

// E2E-JOB-03. Needs the compose stack and `pnpm seed` (20 published knowledge documents, staff secrets). Run on
// the mobile project. NOT VERIFIED until it is run against the stack.
const ADMIN = 'hr.admin@shapla.test';
const TITLE = 'Leave policy';

test('E2E-JOB-03 knowledge: hr_admin edits a published document, which unpublishes it, then publishes it again', async ({
  browser,
  baseURL,
}) => {
  test.skip(!existsSync(SECRETS), `${SECRETS} is missing: run "pnpm seed" first (NOT VERIFIED)`);
  test.setTimeout(300_000);
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf8')) as Record<string, string>;
  test.skip(!secrets[ADMIN], 'The admin has no seeded secret (NOT VERIFIED)');
  const state = async () =>
    (
      await sql<{ status: string; chunks: number }>(
        `SELECT d.status, (SELECT count(*)::int FROM assistant.chunks c WHERE c.document_id = d.id) AS chunks
           FROM assistant.knowledge_documents d WHERE d.title = $1 AND d.lang = 'en'`,
        [TITLE],
      )
    )[0]!;
  expect(await state()).toMatchObject({ status: 'published' });

  const hr = await staffSignIn(browser, baseURL!, ADMIN, secrets[ADMIN]!);
  await hr.goto('/en/staff/knowledge');
  await expect(hr.getByRole('heading', { level: 1, name: en.staff.knowledge.title })).toBeVisible();
  await expectNoAxeViolations(hr);

  const row = hr.getByRole('row').filter({ hasText: TITLE });
  await row.getByRole('button', { name: new RegExp(`^${en.staff.knowledge.edit}`) }).click();
  await expect(hr.getByText(en.staff.knowledge.editNotice)).toBeVisible();
  await hr
    .getByRole('textbox', { name: en.staff.knowledge.field.body, exact: true })
    .fill('Casual leave is five days a year.\n\n<img src=x onerror=alert(1)>');
  // The preview is plain text: the markup is shown, not run.
  await expect(hr.getByTestId('kb-preview-body')).toContainText('<img src=x onerror=alert(1)>');
  await hr.getByRole('button', { name: en.staff.knowledge.save }).click();
  await expect(row.getByText(en.staff.knowledge.status.draft)).toBeVisible();
  expect(await state()).toEqual({ status: 'draft', chunks: 0 });

  await row.getByRole('button', { name: new RegExp(`^${en.staff.knowledge.publish}`) }).click();
  await expect(row.getByText(en.staff.knowledge.status.published)).toBeVisible();
  expect(await state()).toMatchObject({ status: 'published', chunks: 2 });
  await expectNoAxeViolations(hr);
});
