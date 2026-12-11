// Layout checks of the built site (test/layout.spec.ts): `pnpm --filter @ensydo/site build`, then
// `pnpm --filter @ensydo/site test:layout`. Serves dist/ (test/serve.ts) on SITE_TEST_PORT
// (4322 by default, beside `astro dev`'s 4321; CI job `site` in .github/workflows/ci.yml).
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.SITE_TEST_PORT ?? 4322);

export default defineConfig({
  testDir: 'test',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'line' : 'list',
  use: { baseURL: `http://127.0.0.1:${port}` },
  projects: [
    // The width the cards are checked at; Chromium's desktop user agent picks the desktop card.
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // A phone: Android user agent (its card picked and on top), 412 px wide.
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    // The narrowest common phone width.
    { name: 'small', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } } },
  ],
  webServer: {
    command: `node test/serve.ts ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
