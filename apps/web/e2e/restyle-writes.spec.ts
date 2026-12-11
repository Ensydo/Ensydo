import { expect, type Browser, type Page } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * Custom properties written on the page as it runs restyle only the element they're written on.
 * A custom property inherits unless it's registered as not inherited (`@property`), so a change
 * on an element restyled everything inside it, in the frames where it hurt:
 *
 * - The Android app: Capacitor 8's SystemBars writes the system bars' insets into four custom
 *   properties on `<html>` from native code whenever they change: the keyboard coming up for a new
 *   task's title, going down again, the phone turning (`injectSafeAreaCSS`, android/…/SystemBars.java).
 *   The app reads none of them (it uses `env(safe-area-inset-*)`), yet each write restyled the
 *   whole page, in the frames of the new-task card's opening (the user's S23: a native script of
 *   27–129 ms, all of it style; 4yqDa6nV). Registered in layout.css.
 * - The glass (lib/glass.ts) writes the room under the header and the bottom padding on the view's
 *   scroller: ~860 elements, all the rows, restyled at once a moment after a new task was saved
 *   (Qxrbt0GC). Registered in glass.css.
 *
 * Counted, not timed: from a Chrome trace of the write and the restyle it asks for.
 */

/** At most this many restyled per write: the element itself, and what a frame of an idle app does */
const RESTYLED = 20;

type TraceEvent = {
  name: string;
  ph: string;
  ts: number;
  tid: number;
  args?: { elementCount?: number; data?: { message?: string } };
};

/** A phone on a list of 30 tasks */
async function phone(browser: Browser, name: string) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const page = await ctx.newPage();
  await setUp(page, `e2e-restyle-${name}-${Date.now()}`, async (s) => {
    s.open(
      await s.list('Home', {
        tasks: Array.from({ length: 30 }, (_, i) => `Task number ${i + 1}`),
      }),
    );
  });
  await touchAgain(page);
  await expect(page.locator('main [data-testid=task]').first()).toBeVisible();
  return page;
}

/** Elements restyled by `script` (run as a classic script, then the restyle its frame would do) */
async function restyledBy(browser: Browser, page: Page, script: string): Promise<number> {
  await page.waitForTimeout(300);
  await browser.startTracing(page, { categories: ['devtools.timeline', 'blink.console'] });
  await page.evaluate((s) => {
    console.timeStamp('write');
    (0, eval)(s);
    void document.body.offsetHeight;
    console.timeStamp('done');
  }, script);
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };
  const mark = (m: string) =>
    trace.traceEvents.find((e) => e.name === 'TimeStamp' && e.args?.data?.message === m);
  const [from, to] = [mark('write'), mark('done')];
  expect(from && to, 'marks in the trace').toBeTruthy();
  return trace.traceEvents
    .filter(
      (e) =>
        e.name === 'UpdateLayoutTree' && e.tid === from!.tid && e.ts >= from!.ts && e.ts <= to!.ts,
    )
    .reduce((n, e) => n + (e.args?.elementCount ?? 0), 0);
}

const elements = (page: Page) => page.evaluate(() => document.getElementsByTagName('*').length);

test("the Android app's inset writes restyle only <html>, not the page", async ({ browser }) => {
  test.skip(browser.browserType().name() !== 'chromium', 'Chrome traces');
  const page = await phone(browser, 'insets');
  const all = await elements(page);
  // Capacitor's script (SystemBars.java), with the insets in: as the app starts, then the keyboard
  // up (no bottom inset) and down again.
  const native = (top: number, bottom: number) => `
    try {
      document.documentElement.style.setProperty("--safe-area-inset-top", "${top}px");
      document.documentElement.style.setProperty("--safe-area-inset-right", "0px");
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "${bottom}px");
      document.documentElement.style.setProperty("--safe-area-inset-left", "0px");
    } catch(e) { console.error('Error injecting safe area CSS:', e); }
  `;
  const insets: [number, number][] = [
    [24, 48],
    [24, 0],
    [24, 48],
  ];
  for (const [i, [top, bottom]] of insets.entries()) {
    const restyled = await restyledBy(browser, page, native(top, bottom));
    console.log(`insets ${i + 1} (${top}/${bottom}): ${restyled} of ${all} elements restyled`);
    expect(restyled, `insets ${i + 1}: elements restyled`).toBeLessThanOrEqual(RESTYLED);
  }
});

test("the glass's sizes on the view's scroller restyle only the scroller, not its rows", async ({
  browser,
}) => {
  test.skip(browser.browserType().name() !== 'chromium', 'Chrome traces');
  const page = await phone(browser, 'glass');
  const scroller = page.locator('[data-glass-scroller]');
  await expect(scroller).toHaveCount(1);
  await expect(scroller).toHaveCSS('padding-top', /^[1-9]/);
  const all = await elements(page);
  // As lib/glass.ts writes them when what's above the view or the room at its bottom changes size
  // (and back again)
  for (const [name, by] of [
    ['--glass-pad', 1],
    ['--glass-pad', -1],
    ['--glass-pb', 8],
    ['--glass-pb', -8],
  ] as const) {
    const restyled = await restyledBy(
      browser,
      page,
      `{
        const el = document.querySelector('[data-glass-scroller]');
        const now = parseFloat(el.style.getPropertyValue('${name}')) || 0;
        el.style.setProperty('${name}', (now + ${by}) + 'px');
        void getComputedStyle(el).paddingBottom;
      }`,
    );
    console.log(`${name} ${by > 0 ? '+' : ''}${by}px: ${restyled} of ${all} elements restyled`);
    expect(restyled, `${name} ${by}px: elements restyled`).toBeLessThanOrEqual(RESTYLED);
  }
});
