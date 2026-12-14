import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * The black-box API suite (README.md): `pnpm --filter @ensydo/server test:api` with API_BASE_URL
 * and the others set. Not part of `pnpm test`, which runs the in-process tests.
 */
const hits = join(tmpdir(), `ensydo-api-hits-${process.pid}`);
process.env.API_HITS_DIR = hits;
// The run's id for its first account (client.ts firstPerson), the same in every file.
process.env.API_RUN ??= randomBytes(4).toString('hex');

export default defineConfig({
  root: join(import.meta.dirname, '../..'),
  test: {
    include: ['test/api/**/*.test.ts'],
    // One file at a time: the servers' rate limits count per address, and all of it comes from here.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    setupFiles: [join(import.meta.dirname, 'setup.ts')],
    reporters: ['default', join(import.meta.dirname, 'reporter.ts')],
  },
});
