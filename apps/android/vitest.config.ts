import { defineConfig } from 'vitest/config';

// The build scripts' tests.
export default defineConfig({
  // licenses.ts reads packages with apps/web/dev/licenses.ts, whose tsconfig is only there after
  // `svelte-kit sync`: these tests need none.
  oxc: { tsconfig: false },
  test: { include: ['scripts/**/*.test.ts', 'native/tokens/*.test.ts'] },
});
