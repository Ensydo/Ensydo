/**
 * `packages/core`'s tests against the Rust kernel (crates/AGENTS.md, "The WASM shim"): the same
 * test files, with each core export swapped for its WASM port or a not-ported stub (plugin.ts).
 * Run through `run.sh` (builds the WASM first) or `pass-share.ts`.
 */
import { defineConfig } from 'vitest/config';
import { coreSrc, NOT_KERNEL_TESTS, shim } from './plugin.ts';

export default defineConfig({
  plugins: [shim()],
  test: {
    root: coreSrc,
    include: ['**/*.test.ts'],
    exclude: ['**/node_modules/**', ...NOT_KERNEL_TESTS],
    testTimeout: 30_000,
  },
});
