import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 A/AA automated checks; the page must be settled before calling. */
export async function expectNoAxeViolations(page: Page) {
  await page.waitForLoadState('networkidle'); // dev-mode recompiles can reload the page mid-scan
  // After a client-side navigation Next can commit the page before its streamed <title>, and networkidle (already
  // reached by the first load) does not wait for it. A title that never arrives, or is only the app name, fails here.
  await expect(page).toHaveTitle(/\S · \S/);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    `axe violations on ${page.url()}`,
  ).toEqual([]);
}
