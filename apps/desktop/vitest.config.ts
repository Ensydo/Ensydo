import { defineConfig } from 'vitest/config';

// Unit tests only: e2e/ is Playwright's (pnpm test:e2e).
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
