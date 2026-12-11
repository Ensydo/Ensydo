/**
 * Part of `pnpm motion:check`: a task's row in sight is never skipped once it was drawn
 * (w7KCMvKf). Rows have `content-visibility: auto` (layout.css); one that animates is drawn in
 * full for that (`drawn`, lib/motion/measure.svelte.ts). Put back to `auto` while in sight,
 * Chromium counted it skipped for its next frame, and on a busy phone that frame stayed up while
 * the page worked: a task just added vanished for ~400 ms, checkbox and all (title-glide
 * phone-new, 1 in 8 under load). Now it's put back once out of sight (lib/near.ts
 * `drawnUntilAway`). What the browser says of each row (`contentvisibilityautostatechange`) is
 * recorded through each scenario's steps, the CPU slowed 6×; no row drawn before may be said
 * skipped while in sight. (phone-new, 6 workers: main's code skipped Saffron in 2 of 24 runs,
 * the fix in none of 48.)
 */
import { expect, test, type Page } from './fixtures';
import { perform, touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';

declare global {
  interface Window {
    skippedInSight?: string[];
  }
}

/** New tasks added and cards closing into their rows, on a phone */
const PATHS = ['phone-new', 'path-phone-one', 'phone-upcoming-up'];

test.use({ channel: 'chromium' });

for (const id of PATHS) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id)!;
  test(`rows in sight stay drawn: ${id}`, async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await watchSkips(page);
    const stage = await openStage(page, id, { rest: 0, setup: true, init: touchOnlyPhone });
    const cdp = await stage.cdp();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    for (const action of scenario.sequence) {
      const gesture = await stage.gesture(action);
      if (!gesture) continue;
      await perform(page, gesture, stage.phone);
      await page.evaluate(() => window.motionStage!.settled());
      // (Past the put-back: drawn's timer runs out after the motion.)
      await page.waitForTimeout(800);
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    expect(await page.evaluate(() => window.skippedInSight)).toEqual([]);
    await context.close();
  });
}

async function watchSkips(page: Page) {
  await page.addInitScript(() => {
    window.skippedInSight = [];
    /**
     * Rows drawn already: said not skipped, or drawn in full by the app (an inline
     * `content-visibility`). A row just put in is decided skipped for a frame or two, under the
     * card that adds it: not what this is about.
     */
    const shown = new WeakSet<Element>();
    new MutationObserver((records) => {
      for (const r of records)
        if ((r.target as HTMLElement).style?.contentVisibility) shown.add(r.target as Element);
    }).observe(document, { attributes: true, attributeFilter: ['style'], subtree: true });
    document.addEventListener(
      'contentvisibilityautostatechange',
      (e) => {
        const el = e.target as HTMLElement;
        if (!el.matches('[data-testid=task]')) return;
        if (!(e as Event & { skipped: boolean }).skipped) {
          shown.add(el);
          return;
        }
        if (!shown.has(el)) return;
        const r = el.getBoundingClientRect();
        if (r.bottom > 0 && r.top < innerHeight && r.height > 0)
          window.skippedInSight!.push(el.textContent!.trim().slice(0, 30));
      },
      true,
    );
  });
}
