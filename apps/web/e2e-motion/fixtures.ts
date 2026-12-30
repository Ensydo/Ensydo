import { expect, test as base, type Browser, type Page } from '@playwright/test';

export { _android, chromium, expect } from '@playwright/test';
export type {
  Browser,
  BrowserContext,
  CDPSession,
  ConsoleMessage,
  Locator,
  Page,
  Request,
} from '@playwright/test';

/**
 * Playwright for the motion specs, with the hot-path guard's check (qG079enN): a builder that walks
 * every task (`coldPath`, lib/hot-path.ts) ran between an input and its first frame, against the
 * tap-first rule 2 (docs/development.md#a-tap-does-only-its-first-frame). The stage asks for the
 * guard (stage.ts), a dev build has it anyway; each `[hot-path]` line a page logs fails the test
 * after it. Specs import `test` from here, not from '@playwright/test' (ESLint says so).
 */
/** This test's reports, from every page watched */
const hotPaths: string[] = [];
const watched = new WeakSet<Page>();

/**
 * Collects `page`'s hot-path reports for the test it's in. Every page of a context the test made
 * with `browser.newContext` is watched; `openStage` watches its page too, wherever it came from
 * (an Android device's browser, a browser of the spec's own).
 */
export function watchHotPaths(page: Page) {
  if (watched.has(page)) return;
  watched.add(page);
  page.on('console', (m) => {
    if (m.text().startsWith('[hot-path]')) hotPaths.push(m.text());
  });
}

/** The tap-first survey lists the reports with its numbers instead (first-frame.spec.ts) */
const SURVEY = !!process.env.MOTION_TAP_FIRST;

export const test = base.extend<{ hotPathCheck: void }, { browser: Browser }>({
  browser: [
    async ({ browser }, use) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const ctx = await newContext(options);
        ctx.on('page', watchHotPaths);
        return ctx;
      };
      await use(browser);
    },
    { scope: 'worker' },
  ],
  hotPathCheck: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures it needs from it
    async ({}, use) => {
      hotPaths.length = 0;
      await use();
      const found = hotPaths.splice(0);
      if (!SURVEY)
        expect(found, 'the hot-path guard: a whole-account builder in a tap').toEqual([]);
    },
    { auto: true },
  ],
});
