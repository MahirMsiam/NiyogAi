import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // A fake microphone that is allowed without a prompt, so the voice interview can be recorded.
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 800 } } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    // CI runs the production build (`pnpm build` happens in the workflow); locally use the dev server.
    command: process.env.CI ? `pnpm start --port ${PORT}` : `pnpm dev --port ${PORT}`,
    url: `${baseURL}/api/v1/ping`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // Pino writes to stdout; without this a CI failure inside the app (worker, job retries) is invisible.
    stdout: process.env.CI ? 'pipe' : 'ignore',
    stderr: 'pipe',
    env: { APP_URL: baseURL, AI_FAKE: '1', DOCUMENT_VERIFIER: 'fake' },
  },
});
