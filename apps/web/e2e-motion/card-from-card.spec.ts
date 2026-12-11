/**
 * A phone's task opened from another task's card (XYNG44if): its
 * parent's link at the card's top, the parent's row scrolled away above. The list brings the row
 * into view as the parent opens; the parent's card opened lined up with where the row had been,
 * clamped to the list's top: under the status bar and the list's header, its title behind the
 * clock. Now it opens where the card it came from was ("where the open task is"), below the status
 * bar, and stays there on every frame.
 */
import { expect, test, type Page } from './fixtures';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

/** The phone's status bar (Android's is ~24–50 px), played with CDP's safe-area override */
const STATUS_BAR = 40;

/** The open card's (not the one closing) top and bottom on every frame from now on */
async function record(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { tops_: { top: number; bottom: number; id: string }[] };
    w.tops_ = [];
    const look = () => {
      const c = document.querySelector<HTMLElement>('[data-float-card]:not([data-closing])');
      if (c?.style.visibility !== 'hidden' && c) {
        const r = c.getBoundingClientRect();
        w.tops_.push({ top: r.top, bottom: r.bottom, id: c.dataset.floatTask ?? '' });
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { tops_: { top: number; bottom: number; id: string }[] }).tops_,
    );
}

test('phone: a parent opened from its subtask’s card opens where that was, below the status bar', async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send(
    'Emulation.setSafeAreaInsetsOverride' as never,
    {
      insets: { top: STATUS_BAR, topMax: STATUS_BAR },
    } as never,
  );
  const stage = await openStage(page, 'phone-open-parent', { init: touchOnlyPhone });
  await stage.act('open');
  await stage.settled();
  const sub = page.locator('[data-float-card]');
  await expect(sub).toHaveCount(1);
  const from = (await sub.boundingBox())!;
  const subId = await sub.getAttribute('data-float-task');
  const stop = await record(page);
  await stage.act('open-parent');
  await expect(page.locator('[data-float-card]:not([data-closing])')).toHaveCount(1);
  await stage.settled();
  const frames = (await stop()).filter((f) => f.id !== subId);
  expect(frames.length).toBeGreaterThan(0);
  const shown = frames.map((f) => `${Math.round(f.top)}-${Math.round(f.bottom)}`).join(' ');
  // Every frame on the screen below the status bar.
  const out = frames.filter((f) => f.top < STATUS_BAR || f.bottom > PHONE.viewport.height);
  expect(out.length, `the parent's card out of the safe area: ${shown}`).toBe(0);
  // At rest where the subtask's card was.
  const end = (await page.locator('[data-float-card]:not([data-closing])').boundingBox())!;
  expect(
    Math.abs(end.y - from.y),
    `where the card it came from was (${from.y}): ${shown}`,
  ).toBeLessThan(2);
});
