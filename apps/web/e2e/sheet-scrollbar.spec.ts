import { expect, type Browser } from '@playwright/test';
import { test, settled, setUp, tasks } from './helpers';

// Phones: a sheet with more in it than it shows has a scrollbar at its right edge, at rest too,
// so what's below its edge isn't missed (osXbhT2k). One that shows all it holds has none.

async function phone(browser: Browser, user: string, height: number) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height },
  });
  const a = await ctx.newPage();
  await setUp(a, `${user}-${Date.now()}`);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  // Settings, by taps (a click is a mouse's: the app would take it for one from then on).
  await a.getByTestId('fab-places').tap();
  await a.getByTestId('nav-menu-places').getByTestId('browse-settings').tap();
  await expect(a.getByTestId('settings-sheet')).toBeVisible();
  await settled(a);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a, sheet: a.getByTestId('settings-sheet') };
}

test(
  'phone: a sheet that goes on below its edge shows a scrollbar along what scrolls, at rest too, and it follows the scroll (osXbhT2k)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, sheet } = await phone(browser, 'e2e-sheet-bar', 560);
    const nav = sheet.locator('nav[data-sheet-scroll]');
    expect(await nav.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true);
    const bar = sheet.getByTestId('sheet-scroll-indicator');
    const thumb = sheet.getByTestId('sheet-scroll-indicator-thumb');
    const opacity = () => bar.evaluate((el) => Number(getComputedStyle(el).opacity));

    // At rest, without a touch: there, at the sheet's right edge, along the list.
    await expect.poll(opacity).toBe(1);
    const box = (await sheet.boundingBox())!;
    const list = (await nav.boundingBox())!;
    const track = (await bar.boundingBox())!;
    expect(track.x + track.width).toBeGreaterThan(box.x + box.width - 8);
    expect(track.x + track.width).toBeLessThanOrEqual(box.x + box.width);
    expect(track.y).toBeGreaterThanOrEqual(list.y);
    expect(track.y + track.height).toBeLessThanOrEqual(list.y + list.height);
    const at = async () => {
      const t = (await thumb.boundingBox())!;
      return { top: t.y - track.y, end: track.y + track.height - (t.y + t.height), h: t.height };
    };
    // At the top: the thumb at the track's top, shorter than the track (there's more below).
    const top = await at();
    expect(top.top).toBeLessThan(1);
    expect(top.h).toBeLessThan(track.height - 4);

    // Scrolled to the end: the thumb at the track's end, while it scrolls and once it rests.
    await nav.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
    await expect(bar).toHaveAttribute('data-scrolling', '');
    await expect.poll(async () => (await at()).end).toBeLessThan(1.5);
    await expect(bar).not.toHaveAttribute('data-scrolling', '', { timeout: 5_000 });
    expect((await at()).end).toBeLessThan(1.5);
    expect(await opacity()).toBe(1);
    // (At rest nothing runs on the page for it: its scroll timeline is only on while it scrolls.)
    // (Its colour eases back first.)
    await expect.poll(() => thumb.evaluate((el) => el.getAnimations().length)).toBe(0);
    await ctx.close();
  },
);

test(
  'phone: a sheet that shows all it holds has no scrollbar (osXbhT2k)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, sheet } = await phone(browser, 'e2e-sheet-no-bar', 1400);
    const nav = sheet.locator('nav[data-sheet-scroll]');
    expect(await nav.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    const bar = sheet.getByTestId('sheet-scroll-indicator');
    expect(await bar.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(0);
    await ctx.close();
  },
);

test(
  'phone: a task’s sheet half open shows its scrollbar too, ending on the screen, and above its footer once it’s up (osXbhT2k, 7rhbe5tw)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 640 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-sheet-bar-task-${Date.now()}`, async (s) =>
      s.open(await s.list('Errands', { tasks: [{ title: 'Long one' }] })),
    );
    await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
    await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').tap();
    const sheet = a.getByTestId('task-sheet');
    await expect(sheet).toHaveAttribute('data-half', '');
    // More in it than it shows (a block added at its end: what it holds growing after it opened;
    // flex: none, as the scroller is a flex column).
    const scroller = sheet.locator('[data-sheet-scroll]');
    await scroller.evaluate((el) => {
      const more = document.createElement('div');
      more.style.cssText = 'height: 1500px; flex: none';
      el.append(more);
    });
    await settled(a);
    await a.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true);
    const bar = sheet.getByTestId('sheet-scroll-indicator');
    const opacity = () => bar.evaluate((el) => Number(getComputedStyle(el).opacity));
    // Half open: there too (all a sheet holds below the screen's edge isn't obvious), on the
    // screen, the thumb a share of what's in sight.
    await expect.poll(opacity).toBe(1);
    const half = (await bar.boundingBox())!;
    const halfFoot = await sheet.locator('[data-sheet-footer]').boundingBox();
    expect(half.y + half.height).toBeLessThanOrEqual(
      halfFoot ? halfFoot.y : a.viewportSize()!.height,
    );
    const halfThumb = (await sheet.getByTestId('sheet-scroll-indicator-thumb').boundingBox())!;
    expect(halfThumb.height).toBeLessThan(half.height - 4);

    // All the way up: the bar, ending above the footer.
    await scroller.evaluate((el) =>
      el.dispatchEvent(new CustomEvent('sheetexpand', { bubbles: true })),
    );
    await expect(sheet).not.toHaveAttribute('data-half', '');
    await expect.poll(opacity).toBe(1);
    await settled(a);
    const track = (await bar.boundingBox())!;
    const foot = await sheet.locator('[data-sheet-footer]').boundingBox();
    const screen = a.viewportSize()!.height;
    expect(track.y + track.height).toBeLessThanOrEqual(foot ? foot.y : screen);
    await ctx.close();
  },
);
