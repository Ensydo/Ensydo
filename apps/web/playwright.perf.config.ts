import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * The large-account budgets (e2e-perf/, u6vvre0Z), kept out of `pnpm test:e2e` and every landing:
 * perf-nightly.yaml runs them against main's image. The same server as the end-to-end tests
 * (webServer, E2E_BASE_URL and TEST_INSTANCE as in playwright.config.ts). One test at a time, no
 * retries: a budget that fails only sometimes is a real cost.
 */
export default defineConfig({
  ...base,
  testDir: 'e2e-perf',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // Seeding 10,000 tasks, their first sync, and the rounds on a phone at 4× CPU.
  timeout: 40 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  projects: [
    {
      name: 'perf',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          // As the e2e config, and /dev/shm in a container is only 64 MB (the screenshots' config).
          args: [...(base.projects![0]!.use!.launchOptions!.args ?? []), '--disable-dev-shm-usage'],
        },
      },
    },
  ],
});
