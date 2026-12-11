import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // A fixed forge (src/forge.ts), so no test depends on the checkout's remote or CI's env.
    env: { ENSYDO_FORGE: 'https://forge.example/owner/ensydo' },
    // cli.test.ts changes the working directory (git runs there): not allowed in worker threads.
    pool: 'forks',
    // `pnpm test:coverage` (CI) fails below these floors. Raise them when you add tests, never
    // lower them (AGENTS.md, Testing).
    coverage: {
      include: ['src/**/*.ts'],
      // ship.ts is ensydo-ship's I/O (Gitea runs, docker, the deploy-repo push), tried on real releases;
      // its decisions are in ship-logic.ts, tested. remote-check.ts likewise (dev-check.ts), and
      // dev/land's and dev/affected-specs' git, pnpm and Gitea runs (land-logic.ts, affected.ts;
      // affected-replay.test.ts runs affected-specs.ts on real commits), and e2e-main.yaml's
      // docker runs and its release watcher (main-e2e.ts; main-e2e-logic.ts decides, tested), and
      // runners-cli.ts (runners.ts decides, tested), and play-google.ts (the Play API; play.ts
      // decides, tested).
      exclude: [
        'src/**/*.test.ts',
        'src/ship.ts',
        'src/remote-check.ts',
        'src/land.ts',
        'src/runners-cli.ts',
        'src/affected-specs.ts',
        'src/main-e2e.ts',
        'src/play-google.ts',
      ],
      reporter: ['text-summary'],
      thresholds: { lines: 90, statements: 90, branches: 88, functions: 90 },
    },
  },
});
