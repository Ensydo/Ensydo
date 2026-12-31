import { expect, type Page } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * Phones: the nav pill grown into its menu is the same material as the header's pill (zSQMs5AG:
 * thick glass over the pill's edge and rim layers let through a quarter of what the header did,
 * far less see-through than the other glass; since the islands, BOuZt1bm, both
 * wear the islands' material, solid). Pixels, light and dark: how much of what's under it shows through
 * (a black, then a white page under both), the menu's against the header pill's in the same frame,
 * with the menu's scrim over both.
 */

const many = Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`);

/** A page of one colour under everything in the view (under the glass and the scrim) */
const under = (page: Page, color: string) =>
  page.evaluate(async (color) => {
    let block = document.getElementById('e2e-under');
    if (!block) {
      block = document.createElement('div');
      block.id = 'e2e-under';
      document.querySelector('[data-glass-scroller]')!.append(block);
    }
    block.style.cssText = `position:fixed;inset:0;z-index:1;background:${color}`;
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
  }, color);

type Box = { x: number; y: number; width: number; height: number };

/**
 * How much of what's under each box shows through it (0 none, 1 all): the median of how far its
 * pixels move between a black and a white page under it (text and icons on it don't move)
 */
const showThrough = async (page: Page, boxes: Box[]) => {
  const shots: string[][] = [];
  for (const color of ['black', 'white']) {
    await under(page, color);
    shots.push(
      await Promise.all(
        boxes.map(async (clip) =>
          (await page.screenshot({ clip, scale: 'css' })).toString('base64'),
        ),
      ),
    );
  }
  return page.evaluate(async ([black, white]) => {
    const pixels = async (png: string) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, img.width, img.height).data;
    };
    const out: number[] = [];
    for (let i = 0; i < black!.length; i++) {
      const [p, q] = [await pixels(black![i]!), await pixels(white![i]!)];
      const d: number[] = [];
      for (let j = 0; j < p.length; j += 4) d.push(Math.abs(q[j + 1]! - p[j + 1]!) / 255);
      d.sort((x, y) => x - y);
      out.push(d[Math.floor(d.length / 2)]!);
    }
    return out;
  }, shots);
};

// (Light only: both surfaces are solid, the same material in either theme.)
for (const theme of ['light'] as ('light' | 'dark')[])
  test(
    `phone, ${theme}: the open nav pill is the header pill's material`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2.625,
        viewport: { width: 390, height: 800 },
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-glass-pill-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { tasks: many }));
      });
      await touchAgain(a);
      await expect(a.locator('html')).toHaveAttribute('data-glass', '');
      if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
      // Scrolled: the header is a pill (at the list's top there's none)
      await a.locator('[data-glass-scroller]').evaluate((e) => (e.scrollTop = 200));
      await expect(a.locator('html')).toHaveAttribute('data-islands-scrolled', '');
      const head = a.locator('[data-list-pane] > [data-page-top] > header');
      await expect
        .poll(() => head.evaluate((h) => getComputedStyle(h, '::before').opacity))
        .toBe('1');

      // (A place's card, not +'s hold menu: + has aria-expanded too, FFDjCKKn.)
      await a
        .locator('[data-testid=nav-bar] [aria-expanded]:not([data-testid=fab-add])')
        .first()
        .tap();
      await expect(a.locator('[data-testid=nav-bar] [aria-expanded=true]')).toBeVisible();
      const shape = a.locator('[data-testid=nav-bar] .pill-shape');
      await expect(shape).not.toHaveAttribute('data-rest');
      // (Grown all the way: its box is the menu's.)
      const surface = a.locator('[data-testid=nav-bar] .pill-surface-clip');
      await expect
        .poll(() => surface.evaluate((e) => getComputedStyle(e).clipPath))
        .toMatch(/^inset\(1px/);
      // The scrim over both is there too: still fading in, it darkened the header pill between the
      // black and the white shot, which counted as showing through (AGvzrtMO).
      await expect(a.getByTestId('nav-scrim')).toHaveCSS('opacity', '1');

      // What's under it shows through as little as under the header pill (the rim's hairline
      // aside): nothing, both solid (Ir5myzEx). In a strip of the pill between its
      // title and its ⋯, and all over the menu
      const strip = await head.evaluate((h) => {
        const r = h.getBoundingClientRect();
        const c = getComputedStyle(h, '::before');
        const top = r.top + parseFloat(c.top) + parseFloat(c.translate.split(' ')[1] ?? '0');
        const left = r.left + parseFloat(c.left);
        const width = parseFloat(c.width);
        return { x: left + 0.55 * width, y: top + 12, width: 0.3 * width - 40, height: 20 };
      });
      const menu = (await surface.boundingBox())!;
      const [pill, open] = await showThrough(a, [strip, menu]);
      // As much shows through the open menu as through the header pill (it was far more, zSQMs5AG)
      expect(pill!, 'under the header pill').toBeLessThanOrEqual(0.02);
      expect(open, `under the menu (the header pill: ${pill})`).toBeGreaterThanOrEqual(
        0.85 * pill! - 0.02,
      );
      expect(open, `under the menu (the header pill: ${pill})`).toBeLessThanOrEqual(
        1.1 * pill! + 0.02,
      );
      await ctx.close();
    },
  );
