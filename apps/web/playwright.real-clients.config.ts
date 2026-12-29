import { defineConfig } from '@playwright/test';

// Once, here: the workers get it from the environment, and find their tests by the same names.
process.env.SEED ||= String(Math.floor(Math.random() * 1e6) + 1);

/**
 * The real clients together (docs/development.md): two people's phones, CLIs and browser tabs at
 * random on one server. `pnpm test:real-clients`; no retries: what's timed can't be repeated, and
 * a red run is a find.
 */
export default defineConfig({
  testDir: 'e2e-real-clients',
  outputDir: 'test-results/real-clients',
  fullyParallel: true,
  workers: Number(process.env.WORKERS ?? 1),
  retries: 0,
  timeout: Number(process.env.WORK ?? 40) * 1000 + 420_000,
  reporter: [['list']],
  use: { trace: 'off' },
});
