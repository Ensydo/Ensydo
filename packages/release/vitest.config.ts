import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // cli.test.ts changes the working directory (git runs there): not allowed in worker threads.
    pool: 'forks',
    // `pnpm test:coverage` (CI) fails below these floors. Raise them when you add tests, never
    // lower them (AGENTS.md, Testing).
    coverage: {
      include: ['src/**/*.ts'],
      // affected-specs.ts is dev/affected-specs' git and gh runs (affected.ts decides, tested), and
      // play-google.ts the Play API (play.ts decides, tested).
      exclude: ['src/**/*.test.ts', 'src/affected-specs.ts', 'src/play-google.ts'],
      reporter: ['text-summary'],
      // Branches 85: ~45 of affected*.ts's branches are only reached by replays of real commits.
      thresholds: { lines: 91, statements: 90, branches: 85, functions: 92 },
    },
  },
});
