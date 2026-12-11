import { defineConfig } from 'vitest/config';

/** Date logic that works in local time: run again in zones with DST (EU and US switch on different days). */
const zoned = [
  'src/reminders.test.ts',
  'src/repeat.test.ts',
  'src/habits.test.ts',
  'src/dates.test.ts',
];

export default defineConfig({
  test: {
    // `pnpm test:coverage` (CI) fails below these floors. Raise them when you add tests, never
    // lower them (AGENTS.md, Testing).
    coverage: {
      include: ['src/**/*.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 92, statements: 90, branches: 84, functions: 91 },
    },
    // The property tests (view.test.ts) run one test per seed, each well under 1 s under coverage
    // here; a loaded runner can be 10x slower (RSeX3XHy). 5 s is the default.
    projects: [
      { test: { name: 'core', include: ['src/**/*.test.ts'], testTimeout: 30_000 } },
      ...['Europe/Berlin', 'America/New_York'].map((TZ) => ({
        test: { name: TZ, include: zoned, env: { TZ }, testTimeout: 30_000 },
      })),
    ],
  },
});
