import { defineConfig } from '@playwright/test';
import marketing from './playwright.marketing.config';

/**
 * `pnpm play:shots`: the Android app's screens for Google Play (e2e-marketing/play.spec.ts), from
 * the marketing site's demo data. Same server as the end-to-end tests (E2E_BASE_URL and
 * TEST_INSTANCE as in playwright.config.ts); the pictures land in $PLAY_DIR (default:
 * ../android/store/pictures/screens). apps/android `pnpm pictures` runs this and frames them.
 */
export default defineConfig({
  ...marketing,
  testIgnore: undefined,
  testMatch: 'play.spec.ts',
});
