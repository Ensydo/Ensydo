import { defineConfig, devices } from '@playwright/test';

/** dev/start-bench.spec.ts against a running e2e server (E2E_BASE_URL), one test at a time. */
export default defineConfig({
  testDir: '.',
  testMatch: 'start-bench.spec.ts',
  workers: 1,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_BASE_URL,
    reducedMotion: 'reduce',
  },
});
