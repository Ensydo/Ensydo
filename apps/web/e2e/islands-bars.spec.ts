import { expect, type Page } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * Phones: the list runs on under Android's status bar and navigation bar, and the page fades into
 * both edges (BOuZt1bm, uv3lhwMY): the page's
 * colour at the very edge (over most of the bar; 70 % of it at most, never solid), to nothing 24 px past it; smoothly, no step
 * where the bar ends (GSL6hjh5: the glass once stopped hard against the bar). Without bars (a
 * phone's browser) it fades into the window's edges over 24 px. Pixels, light and dark, with the
 * bars' insets (CDP's safe-area override: a status bar, 3-button and gesture navigation) and
 * without.
 */

// (Blur painted at a phone's pixel ratio: headless Chromium's software path skips it otherwise.)
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

const many = Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`);

/**
 * Something dark (light in the dark theme) under everything in the view, a column of pixels down
 * the window's right edge (clear of the pills), and the page's colour and the thing's, as bytes
 */
const column = async (page: Page) => {
  // (Its x clear of the pills, which are hidden anyway.)
  const { x, bg, fg, h } = await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const scroller = document.querySelector<HTMLElement>('[data-list-pane] [data-glass-scroller]')!;
    scroller.scrollTop = 300;
    const block = document.createElement('div');
    block.style.cssText = 'position:fixed;inset:0;z-index:1;background:var(--foreground)';
    scroller.append(block);
    // (The fades alone: the pills and their shadows away.)
    for (const el of document.querySelectorAll<HTMLElement>(
      '[data-list-pane] > [data-page-top], [data-testid=nav-bar], [data-testid=to-top], [data-testid=jump-menu-button]',
    ))
      el.style.visibility = 'hidden';
    for (let i = 0; i < 4; i++) await frame();
    // (As sRGB bytes: the computed colour may be oklab or color(srgb …).)
    const bytes = (v: string) => {
      const probe = document.createElement('div');
      probe.style.cssText = `position:fixed;width:1px;height:1px;background:${v}`;
      document.body.append(probe);
      const g = document.createElement('canvas').getContext('2d')!;
      g.fillStyle = getComputedStyle(probe).backgroundColor;
      g.fillRect(0, 0, 1, 1);
      probe.remove();
      return Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3));
    };
    return {
      x: innerWidth - 6,
      bg: bytes('var(--background)'),
      fg: bytes('var(--foreground)'),
      h: innerHeight,
    };
  });
  const shot = await page.screenshot({ clip: { x, y: 0, width: 1, height: h }, scale: 'css' });
  const rows = await page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, 1, img.height).data;
    return Array.from({ length: img.height }, (_, i) => [d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!]);
  }, shot.toString('base64'));
  return { rows, page: bg, under: fg };
};

/** How far apart two colours are */
const off = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/**
 * One edge's fade, from the edge in (`rows` in order from the window's edge): the page's colour
 * under the bar's first half (the system's icons stay legible), then what's under it coming in, a
 * little more each row, with no hard stop (GSL6hjh5)
 */
const fades = (rows: number[][], bar: number, page: number[], under: number[], edge: string) => {
  const full = off(under, page);
  const seen = rows.slice(0, bar + 28).map((r) => off(r, page));
  const say = `${edge} (${seen.join(' ')})`;
  // (Never solid: the page's colour at 70 % at most, so 30 % of what's under shows; 3OToP5PM.)
  for (let y = 0; y < Math.floor(0.5 * bar); y++) {
    expect(seen[y]!, `${say}: bar row ${y} is never the page's solid colour`).toBeGreaterThan(
      0.2 * full,
    );
    expect(seen[y]!, `${say}: bar row ${y} is mostly the page's colour`).toBeLessThanOrEqual(
      0.35 * full,
    );
  }
  for (let y = 1; y < bar + 26; y++) {
    expect(seen[y]! - seen[y - 1]!, `${say}: row ${y}, no step`).toBeLessThanOrEqual(0.12 * full);
    expect(seen[y]!, `${say}: row ${y}, it only comes in`).toBeGreaterThanOrEqual(seen[y - 1]! - 2);
  }
};

const BARS = [
  { name: 'no bars', top: 0, bottom: 0 },
  { name: 'gesture navigation', top: 28, bottom: 20 },
  { name: '3-button navigation', top: 28, bottom: 48 },
];

// (Light only: the fade is the page's own colour whatever the theme; the bars are what differ.)
for (const theme of ['light'] as ('light' | 'dark')[])
  for (const bars of BARS)
    test(
      `phone, ${theme}, ${bars.name}: the page fades into the bars`,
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
        if (bars.top)
          await (
            await ctx.newCDPSession(a)
          ).send(
            'Emulation.setSafeAreaInsetsOverride' as never,
            { insets: { top: bars.top, bottom: bars.bottom } } as never,
          );
        await setUp(
          a,
          `e2e-islands-bars-${theme}-${bars.top}-${bars.bottom}-${Date.now()}`,
          async (s) => {
            s.open(await s.list('Long', { tasks: many }));
          },
        );
        await touchAgain(a);
        await expect(a.locator('html')).toHaveAttribute('data-islands', '');
        await expect(a.locator('html')).toHaveAttribute('data-glass-phone', '');
        if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
        // The view runs from the window's top; its header starts below the status bar
        const top = await a
          .locator('[data-list-pane]')
          .evaluate((p) => [
            p.getBoundingClientRect().top,
            p.querySelector(':scope > [data-page-top] > header')!.getBoundingClientRect().top,
          ]);
        expect(top[0]).toBe(0);
        expect(top[1]).toBeGreaterThanOrEqual(bars.top);
        const { rows, page, under } = await column(a);
        fades(rows, bars.top, page, under, 'top');
        fades([...rows].reverse(), bars.bottom, page, under, 'bottom');
        await ctx.close();
      },
    );
