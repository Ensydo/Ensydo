import { defineConfig } from 'vitest/config';

// The build scripts' tests; test/ holds device tests run by hand (README.md).
export default defineConfig({
  test: { include: ['scripts/**/*.test.ts', 'native/tokens/*.test.ts'] },
});
