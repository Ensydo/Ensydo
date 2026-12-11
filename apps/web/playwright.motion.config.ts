import { defineConfig, devices } from '@playwright/test';
import { leaseTestInstance } from '../server/dev/test-lease';

/**
 * `pnpm motion:check`: plays every motion lab scenario (src/lib/motion-lab) slowed down with real
 * input and fails on what a person would see as a jump (probe.ts). Needs no API server: the stage
 * runs on demo data, so a plain `vite dev` serves it. MOTION_BASE_URL uses one that's running
 * already (e.g. http://127.0.0.1:58005); otherwise one is started on 8797 + 10·TEST_INSTANCE.
 * See .claude/skills/motion/SKILL.md.
 */
const external = process.env.MOTION_BASE_URL;
// TEST_INSTANCE leased for this run, `auto` picks one (apps/server/dev/test-lease.ts).
const port = 8797 + (external ? 0 : leaseTestInstance()) * 10;

export default defineConfig({
  testDir: 'e2e-motion',
  // Slowed down 20×, a scenario takes a minute or two.
  timeout: 10 * 60_000,
  fullyParallel: true,
  workers: Number(process.env.MOTION_WORKERS ?? 2),
  retries: 0,
  reporter: [['list']],
  outputDir: 'motion-results/.playwright',
  use: {
    baseURL: external ?? `http://127.0.0.1:${port}`,
    ...devices['Desktop Chrome'],
    launchOptions: {
      args: ['--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable'],
    },
  },
  webServer: external
    ? undefined
    : {
        command: `WEB_PORT=${port} pnpm exec vite dev`,
        url: `http://127.0.0.1:${port}/dev/motion`,
        timeout: 120_000,
        reuseExistingServer: true,
        stdout: 'ignore',
      },
});
