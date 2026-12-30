import type { Page } from './fixtures';

/**
 * From now on what `on` animates (the open card and its stand-in, unless given) goes on by a 60 Hz
 * frame with every frame drawn, however long that took: on a busy machine a frame after 100 ms is
 * half a glide on, which is no jump of the card's. Held as it's made: one stalled right then was
 * over before the next frame. What moves without an animation still shows as one.
 */
export async function byFrame(page: Page, on = '[data-float-card], [data-morph-layer]') {
  await page.evaluate((on) => {
    const held = new Set<Animation>();
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      // (Where it starts: once whoever made it has set that)
      queueMicrotask(() => {
        if (a.playState !== 'running' || !this.closest(on)) return;
        const at = a.currentTime ?? 0;
        a.pause();
        a.currentTime = at;
        held.add(a);
      });
      return a;
    };
    const step = () => {
      for (const a of held) {
        const at = Number(a.currentTime) + 1000 / 60;
        if (a.playState === 'paused' && at < Number(a.effect!.getComputedTiming().endTime)) {
          a.currentTime = at;
          continue;
        }
        held.delete(a);
        if (a.playState === 'paused') a.finish();
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, on);
}
