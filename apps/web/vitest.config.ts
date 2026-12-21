import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vitest/config';

/**
 * The web's unit tests run on the core's TS, as they did before @ensydo/kernel: its entry points
 * take `runtime-browser.ts` (the TS) for `#runtime`, also in the node project, where they'd take
 * whatever kernel the checkout has built. Running them on the kernel is a later step of
 * docs/decisions/2026-12-21-no-typescript-core.md (eZLsZ4zG).
 */
const tsCore: Plugin = {
  name: 'ensydo-kernel-ts',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === '#runtime' && importer?.split('?')[0]!.includes('/packages/kernel/src/'))
      return new URL('../../packages/kernel/src/runtime-browser.ts', import.meta.url).pathname;
  },
};

export default defineConfig({
  // Compiles runes in .svelte.ts modules (#lib/format.svelte.ts, imported by dates.ts).
  plugins: [svelte(), tsCore],
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          // dev/: the coverage report's own (dev/coverage-report.ts).
          include: ['src/**/*.test.ts', 'dev/**/*.test.ts'],
          exclude: ['src/**/*.client.test.ts'],
        },
      },
      {
        extends: true,
        resolve: {
          conditions: ['browser'],
          // A test that imports a module using them mocks them (dev/app-state.ts).
          alias: {
            '$app/state': new URL('dev/app-state.ts', import.meta.url).pathname,
            '$app/navigation': new URL('dev/app-navigation.ts', import.meta.url).pathname,
          },
        },
        test: {
          name: 'client',
          include: ['src/**/*.client.test.ts'],
          environment: './dev/client-env.ts',
          server: { deps: { inline: ['svelte'] } },
        },
      },
    ],
    // Logic in .ts modules only: components and routes are tested by e2e.
    // `pnpm test:coverage` (CI) fails below these floors. Raise them when you add tests, never
    // lower them (AGENTS.md, Testing).
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/lib/paraglide/**', 'src/**/*.test.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 30, statements: 29, branches: 29, functions: 27 },
    },
  },
});
