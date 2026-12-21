import { defineConfig } from 'vitest/config';

/** Date logic that works in local time: run again in zones with DST (EU and US switch on different days). */
const zoned = [
  'test/reminders.test.ts',
  'test/repeat.test.ts',
  'test/habits.test.ts',
  'test/dates.test.ts',
];

export default defineConfig({
  test: {
    // The property tests (view.test.ts) run one test per seed, each well under 1 s here; a loaded
    // runner can be 10x slower (RSeX3XHy). 5 s is the default.
    projects: [
      {
        test: {
          name: 'kernel',
          include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
          testTimeout: 30_000,
        },
      },
      ...['Europe/Berlin', 'America/New_York'].map((TZ) => ({
        test: { name: TZ, include: zoned, env: { TZ }, testTimeout: 30_000 },
      })),
    ],
  },
});
