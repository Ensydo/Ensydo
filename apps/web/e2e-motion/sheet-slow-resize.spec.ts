/**
 * A sheet getting shorter on a busy phone keeps its title whole (xDzlhfj8): the rows glide down
 * from above their scroller, which reaches up meanwhile. That reach ended on a timer, the glide
 * starts with the next frame: with that one late, the title was cut off for its last frames.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

test('phone: a sheet getting shorter while the page is busy cuts no row off', async ({ page }) => {
  const stage = await openStage(page, 'phone-routine-resize', { setup: true });
  await stage.act('routine-new');
  await stage.settled();
  await page.evaluate(() => {
    const w = window as unknown as { __cuts: string[]; __glided: number; __done: boolean };
    Object.assign(w, { __cuts: [], __glided: 0, __done: false });
    const sheet = document.querySelector('[data-sheet]')!;
    // Busy from the moment its rows glide, for half their way.
    const observer = new MutationObserver(() => {
      const rows = [
        ...sheet.querySelectorAll<HTMLElement>(
          '[data-glide], [data-sheet-panel] > *, [data-sheet-panel] > * > *',
        ),
      ].filter((el) => !el.closest('[aria-hidden=true]'));
      const gliding = () =>
        rows.filter(
          (el) => el.isConnected && el.getAnimations().some((a) => a.id === 'motion-runtime'),
        );
      if (!gliding().length) return;
      observer.disconnect();
      const until = performance.now() + 150;
      while (performance.now() < until);
      requestAnimationFrame(function frame() {
        const now = gliding();
        if (!now.length) return void (w.__done = true);
        w.__glided++;
        for (const el of now) {
          const r = el.getBoundingClientRect();
          for (let p = el.parentElement; p && p !== sheet; p = p.parentElement) {
            if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
            if (p.scrollHeight > p.clientHeight + 1) continue;
            const cut = p.getBoundingClientRect().top - r.top;
            if (cut > 1)
              w.__cuts.push(`"${el.textContent?.trim().slice(0, 20)}" by ${cut.toFixed(1)} px`);
          }
        }
        requestAnimationFrame(frame);
      });
    });
    observer.observe(sheet, { attributes: true, childList: true, subtree: true });
  });
  await stage.act('routine-kind');
  await page.waitForFunction(() => (window as unknown as { __done: boolean }).__done);
  const { cuts, glided } = await page.evaluate(() => {
    const w = window as unknown as { __cuts: string[]; __glided: number };
    return { cuts: w.__cuts, glided: w.__glided };
  });
  expect(glided, 'frames drawn of the glide').toBeGreaterThan(0);
  expect(cuts, 'rows cut off').toEqual([]);
});
