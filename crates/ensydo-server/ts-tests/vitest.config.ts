import { configDefaults, defineConfig } from 'vitest/config';
import '../../../dev/test-instance';
import { WORKERS } from './env';

/**
 * The server's tests in TypeScript: the migrations' data (migration-data.test.ts) and the CLI
 * against the Rust server (cli*.test.ts, mcp.test.ts; server.ts starts it). Needs Postgres
 * (`pnpm db:up`) and the server built (`cargo build -p ensydo-server`, or ENSYDO_SERVER_BIN).
 * The black-box API suite (api/) has a config of its own.
 */
export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'api/**'],
    globalSetup: ['global-setup.ts'],
    maxWorkers: WORKERS,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
