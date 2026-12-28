import { defineConfig, devices } from '@playwright/test';
import { leaseTestInstance } from '../../dev/test-lease';

// A run in the hour before midnight takes a zone where it's evening (the workers and browsers
// inherit it), so no test starts on one day and ends on the next: a task's feed card is one per
// day, and activity.spec had two (xDzlhfj8). midnight.spec tests the change of day, on its own clock.
if (new Date().getHours() === 23) process.env.TZ = 'America/Sao_Paulo';

// E2E_BASE_URL runs the tests against an already running app (e.g. the Docker image, see
// dev/compose.e2e.yaml). Otherwise the build is served locally by dev/e2e-server.sh.
const external = process.env.E2E_BASE_URL;
// TEST_INSTANCE=n: ports moved by 10·n, leased for this run; `auto` picks a free n
// (dev/test-lease.ts). The workers and the e2e server inherit it.
const instance = external ? 0 : leaseTestInstance();
if (external && process.env.TEST_INSTANCE === 'auto') {
  throw new Error('TEST_INSTANCE=auto picks a server instance; E2E_BASE_URL has one already');
}
const local = `http://127.0.0.1:${8790 + instance * 10}`;
// The local servers' mail goes to dev/e2e-server.sh's Mailpit (e2e/helpers.ts `mailTo`).
if (!external) process.env.E2E_MAILPIT_URL ??= `http://127.0.0.1:${8025 + instance * 10}`;
/**
 * E2E_MOTION=1 (`pnpm test:e2e:motion`): the smoke specs below with motion on, the motion runtime's
 * self-checks failing a test (e2e/helpers.ts MOTION_FAILS). The rest of the suite runs without
 * motion (reducedMotion below), so this is what sees the app's motion in e2e: one spec or so per
 * surface (docs/decisions/one-motion-runtime.md, midway review).
 */
const motion = process.env.E2E_MOTION === '1';
const MOTION_SMOKE = [
  'add-order', // rows coming, a new task's row
  'done-subtasks', // checking off: rows covered, folds
  'follow-move', // a row moved to another place
  'tags-filter', // rows hidden and shown by a filter
  // (drag-groups stays out: its drops assume reduced motion, and 2 of its tests fail with motion on,
  // on main too. Drag's motion is checked by the drag scenarios.)
  'detail-card', // the card opening and closing (desktop)
  'float-card', // the floating card on phones
  'close-fast', // a card closed while it opens
  'new-card-layout', // a new task's card
  'list-menu', // menus
  'sheet-menus', // sheets
  'undo-card', // the undo card above the bar
  'keys', // keyboard paths
];

export default defineConfig({
  testDir: 'e2e',
  ...(motion ? { testMatch: MOTION_SMOKE.map((s) => `${s}.spec.ts`) } : {}),
  timeout: 60_000,
  // Tests run side by side, also those of one file (each test makes its own user), so the
  // workers stay busy to the end instead of one finishing a long file alone (26 → ? min in
  // CI). 2 workers halve the run on a dev machine that several sessions share; E2E_WORKERS=1 when several sessions run e2e at once. One retry, so a test that
  // flaked under load doesn't fail the whole run (Playwright still lists it as flaky).
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? 2),
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: external ?? local,
    // Only a retry records a trace (every failure gets one, as retries is 1): recording every
    // test cost ~16 % memory and ~20 % time on tasks.spec.
    trace: 'on-first-retry',
    // The app without motion (also for contexts tests make themselves, e2e/helpers.ts): animations
    // are motion:check's, and waiting for them was a third of the suite's time. A test
    // of one opts out: browser.newContext(withMotion), or test.use(withMotion) for `page`.
    reducedMotion: motion ? 'no-preference' : 'reduce',
    // Off in the landing check unless a test asks for it (e2e/helpers.ts SERVICE_WORKERS).
    serviceWorkers: process.env.E2E_SERVICE_WORKERS === 'block' ? 'block' : 'allow',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Chromium would otherwise try https:// first for plain-HTTP hosts like http://app:8080.
        launchOptions: {
          args: ['--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable'],
        },
      },
    },
  ],
  webServer: external
    ? undefined
    : {
        // Builds only when the sources changed since build/ was made (dev/build-cached.sh); the
        // server's first release build takes minutes, then cargo has it.
        command: '../../dev/build-cached.sh && ../../dev/e2e-server.sh',
        url: `${local}/api/health`,
        timeout: 900_000,
        reuseExistingServer: false,
        stdout: 'pipe',
      },
});
