/**
 * Part of `pnpm motion:check`: a row dragged to the bottom of a list that scrolls under it. The
 * rows it passes make room by dnd-kit's glide, which starts from where dnd-kit last saw each row.
 * It sees them late (a throttled IntersectionObserver), so while the list autoscrolled a row
 * started a few scroll steps too low: it stepped back 25–37 px, then glided up
 * (https://app.ensydo.com/t/lmg49uGh). Here every glide must start where its row was on the
 * frame before.
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use(DESKTOP);

test('rows making room as the list autoscrolls glide from where they are', async ({ page }) => {
  await openStage(page, 'quick-edit', { init: spy });

  const row = page.locator('main [data-testid=task]', { hasText: 'Rice' }).first();
  const from = (await row.boundingBox())!;
  const main = (await page.locator('main').last().boundingBox())!;
  const x = from.x + 60;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y + from.height / 2 + 10, { steps: 3 });
  // Down to just above Quick edit (over it the list holds still): the list scrolls under the
  // copy, and the rows it passes make room.
  await page.mouse.move(x, main.y + main.height - 110, { steps: 20 });
  await page.waitForTimeout(1500);
  await page.mouse.move(x, main.y + main.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(500);

  const offs = await page.evaluate(
    () => (window as unknown as { offs: { title: string; off: number }[] }).offs,
  );
  expect(offs.length).toBeGreaterThan(3);
  expect(offs.filter((o) => Math.abs(o.off) > 2)).toEqual([]);
});

/** Each row's top in its list when a glide starts, against where it was on the frame before */
function spy() {
  const w = window as unknown as { offs: { title: string; off: number }[] };
  w.offs = [];
  // Each row's top in its list (scroll offset added), every frame, before the page's own
  // callbacks of that frame (registered a frame earlier, so this one runs first).
  const seen = new Map<Element, number>();
  const inList = (el: Element) => {
    const scroller = el.closest('.overflow-y-auto');
    return el.getBoundingClientRect().top + (scroller?.scrollTop ?? 0);
  };
  const frame = () => {
    seen.clear();
    for (const el of document.querySelectorAll('main [data-testid=task]')) seen.set(el, inList(el));
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, keyframes, options) {
    const a = animate.call(this, keyframes, options);
    const was = seen.get(this);
    if (was !== undefined && JSON.stringify(keyframes).includes('translate'))
      w.offs.push({
        title: this.querySelector('[data-testid=task-title]')?.textContent?.trim() ?? '',
        off: Math.round(inList(this) - was),
      });
    return a;
  };
}
