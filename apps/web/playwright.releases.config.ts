import { defineConfig } from '@playwright/test';

// The address the specs' own server listens on (e2e-releases/server.ts), before the base config
// reads it: that one starts no server of its own then.
process.env.E2E_BASE_URL ??= 'http://127.0.0.1:8990';
const { default: base } = await import('./playwright.config');

/**
 * `dev/releases-e2e.sh`: a release arriving while the app is in use, and going back to the one
 * before (e2e-releases/), with two real releases' servers and web builds. Kept out of
 * `pnpm test:e2e`: each test stops and starts the one server at the one address.
 */
export default defineConfig({
  ...base,
  testDir: 'e2e-releases',
  timeout: 180_000,
  workers: 1,
  fullyParallel: false,
  // A server that comes back takes a moment longer than a change on the screen.
  expect: { timeout: 15_000 },
  // A page may load again under a click or a key: what it waited for is gone, and it says so.
  use: { ...base.use, actionTimeout: 15_000 },
});
