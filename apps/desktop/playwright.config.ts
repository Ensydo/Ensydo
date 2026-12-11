import { defineConfig } from '@playwright/test';

/** The desktop app's tests (e2e/): Playwright's Electron support on the built app (dist/). */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  retries: 1,
  reporter: [['list']],
});
