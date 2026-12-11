import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * `pnpm marketing:shots`: the marketing site's screenshots (e2e-marketing/), from curated demo
 * data on a fixed day. Same server as the end-to-end tests (E2E_BASE_URL and TEST_INSTANCE as in
 * playwright.config.ts); the pictures land in $MARKETING_DIR (default: ../site/src/assets/shots).
 */
export default defineConfig({
  ...base,
  testDir: 'e2e-marketing',
  // play.spec.ts is Google Play's (playwright.play.config.ts)
  testIgnore: 'play.spec.ts',
  expect: { timeout: 15_000 },
  timeout: 5 * 60_000,
  retries: 0,
  projects: [
    {
      name: 'marketing',
      use: {
        ...devices['Desktop Chrome'],
        actionTimeout: 15_000,
        launchOptions: {
          args: [...(base.projects![0]!.use!.launchOptions!.args ?? []), '--disable-dev-shm-usage'],
        },
      },
    },
  ],
});
