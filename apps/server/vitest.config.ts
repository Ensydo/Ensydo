import { configDefaults, defineConfig } from 'vitest/config';
// Leases TEST_INSTANCE (or picks one for `auto`) before the workers start, which inherit it.
import './dev/test-instance';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The black-box API suite runs against a server (test/api/README.md, `pnpm test:api`).
    exclude: [...configDefaults.exclude, 'test/api/**'],
    globalSetup: ['test/global-setup.ts'],
    // Sets the tests' data key for code they call without an app (test/env.ts).
    setupFiles: ['test/env.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    // `pnpm test:coverage` (CI) fails below these floors. Raise them when you add tests, never
    // lower them (AGENTS.md, Testing).
    coverage: {
      include: ['src/**/*.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 89, statements: 86, branches: 80, functions: 92 },
    },
    hookTimeout: 30000,
  },
});
