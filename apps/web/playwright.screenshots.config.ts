import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';
import { screenshotDay } from './dev/screenshot-day';

// The run pretends it's a mid-month Wednesday (dev/screenshot-day.ts), so the pictures don't
// depend on the day it runs on. E2E_NOW=… from outside picks another moment, to chase a date's bug.
process.env.E2E_NOW ??= screenshotDay();

/**
 * `pnpm screenshots`: the screenshot tool (e2e-screenshots/), kept out of `pnpm test:e2e`. It runs
 * against the same server as the end-to-end tests (webServer, E2E_BASE_URL and TEST_INSTANCE as in
 * playwright.config.ts); the pictures land in $SCREENSHOTS_DIR (default: screenshots/).
 */
export default defineConfig({
  ...base,
  testDir: 'e2e-screenshots',
  // A screen that can't be reached fails fast instead of waiting for the test's timeout.
  expect: { timeout: 15_000 },
  timeout: 15 * 60_000,
  projects: [
    {
      name: 'screenshots',
      // The spec makes its own desktop and phone contexts.
      use: {
        ...devices['Desktop Chrome'],
        actionTimeout: 15_000,
        launchOptions: {
          // Same as the e2e config, and /dev/shm in a container is only 64 MB: big pictures crash it.
          args: [
            ...(base.projects![0]!.use!.launchOptions!.args ?? []),
            '--disable-dev-shm-usage',
            // Pictures to compare: each tile drawn whole, by one thread. Redrawing only the part
            // that changed leaves other rounding at an icon's edge from run to run.
            ...(process.env.LOOK_CHECK
              ? [
                  '--disable-partial-raster',
                  '--num-raster-threads=1',
                  '--disable-gpu-rasterization',
                ]
              : []),
          ],
        },
      },
    },
  ],
});
