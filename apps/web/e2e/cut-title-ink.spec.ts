import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// A row's title cut for its details (lib/details-place.ts) draws its last kept line on its own,
// over the title's (`[data-cut-line]`, layout.css `[data-details-cut]`). That line took the title's colour as
// read when it was cut, so after the theme changed (light to dark at night) it stayed black on the
// dark list (Etv81Hjz). It now takes its colour from the stylesheet.

const LONG =
  'the inline garden bench should have the exact same wood and finish as both planters and the old table on the deck';

/** The cut line's colour, the title's, and the brightest/darkest of the cut line's pixels */
async function ink(a: Page) {
  const p = tasks(a).filter({ hasText: 'the inline garden bench' }).locator('[data-cut-text]');
  await expect(p).toHaveCount(1);
  // Two frames: the theme's styles applied and drawn.
  await a.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const colours = await p.evaluate((el) => ({
    line: getComputedStyle(el.querySelector('[data-cut-line]')!).color,
    title: getComputedStyle(el.querySelector('[data-testid=task-title]')!).color,
    box: (() => {
      const r = el.getBoundingClientRect();
      const line = el.querySelector('[data-cut-line]')!.getBoundingClientRect();
      return {
        x: r.left + parseFloat(el.style.getPropertyValue('--cut-x')),
        y: r.top + parseFloat(el.style.getPropertyValue('--cut-y')),
        width: line.width,
        height: line.height,
      };
    })(),
  }));
  const png = await a.screenshot({ clip: colours.box });
  const lum = await a.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let min = 255;
    let max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
      min = Math.min(min, l);
      max = Math.max(max, l);
    }
    return { min, max };
  }, png.toString('base64'));
  return { ...colours, lum };
}

// (Light to dark only, the way the bug went: the colour comes from the stylesheet either way.)
for (const [from, to] of [['light', 'dark']] as const)
  test(
    `phone: a cut title's last line keeps the title's colour when the theme goes ${from} to ${to}`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 412, height: 860 },
        hasTouch: true,
        isMobile: true,
        colorScheme: from,
      });
      const a = await ctx.newPage();
      await setUp(
        a,
        `e2e-cut-ink-${from}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        async (s) => {
          const list = await s.list('Cut', {
            tasks: [{ title: LONG, tags: ['home', 'errand', 'call', 'later'] }, 'Short one'],
          });
          s.open(list);
        },
      );
      const before = await ink(a);
      expect(before.line).toBe(before.title);

      await a.emulateMedia({ colorScheme: to });
      await expect
        .poll(async () => (await ink(a)).title, { message: 'the theme changed' })
        .not.toBe(before.title);
      const after = await ink(a);
      expect(after.line, 'the cut line in the new theme').toBe(after.title);
      // What's drawn: light letters on the dark list, dark ones on the light list.
      if (to === 'dark') expect(after.lum.max).toBeGreaterThan(170);
      else expect(after.lum.min).toBeLessThan(90);
      await ctx.close();
    },
  );
