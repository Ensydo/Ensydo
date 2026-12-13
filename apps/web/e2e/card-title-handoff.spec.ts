import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test, withMotion } from './helpers';

/**
 * A card closing in place hands its title over to its row's with the letters where the row's
 * are: on the row's baseline and as wide as the row's title (it must not
 * jump by about 1 pixel in the end). The card's title is a bigger font scaled down to the row's
 * size; met by their lines' middles it landed a pixel low, and where letters' widths are rounded
 * at each size (Linux) it came out a few pixels wider than the row's own.
 *
 * The close is slowed down and held at its end; the letters drawn there are compared with the
 * row's once the card has gone.
 */

const title = 'Weekend market: cheese, rye bread, flowers and eggs from the farm';

/** The box of the dark pixels (the letters) drawn in `clip`, in viewport px */
const ink = async (page: Page, clip: { x: number; y: number; width: number; height: number }) => {
  const png = await page.screenshot({ clip });
  const b = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        // (Letters, not the row's under the card's frosting: that's a faint smear)
        if ((d[i]! + d[i + 1]! + d[i + 2]!) / 3 > 140) continue;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    return { x0, y0, x1, y1 };
  }, png.toString('base64'));
  return { left: clip.x + b.x0, top: clip.y + b.y0, right: clip.x + b.x1, bottom: clip.y + b.y1 };
};

test(
  'desktop: a closing card lands its title on its row title’s letters',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({
      ...withMotion,
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light',
    });
    await ctx.addInitScript(() => {
      localStorage.setItem('ensydo:task-details', '"inline"');
      // Slowed down 20 times (Settings › Animation speed): the ride takes seconds
      localStorage.setItem('ensydo:animation-speed', '"0.05"');
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-title-handoff-${Date.now()}`, async (s) => {
      s.open(await s.list('Market', { tasks: ['Bread', title, 'Butter'] }));
    });
    const row = tasks(a).filter({ hasText: 'Weekend market' }).first();
    const rowTitle = row.getByTestId('task-title');
    await expect(rowTitle).toBeVisible();
    const t = (await rowTitle.boundingBox())!;
    // The title's line, and some room right of it (wider letters show there)
    const clip = { x: t.x - 4, y: t.y - 6, width: t.width + 40, height: t.height + 12 };
    await rowTitle.click();
    await expect(a.locator('[data-float-card] [data-detail-title]')).toHaveValue(title);
    await expect(a.locator('[data-ride-shadow]')).toHaveCount(0, { timeout: 30_000 });

    await a.keyboard.press('Escape');
    // Held at the end of the close: the card's title is where it hands over
    await expect(a.locator('[data-ride-shadow]')).toBeAttached();
    const held = await a.evaluate(
      () =>
        new Promise<boolean>((done) => {
          const look = () => {
            // (Its shadow's strength: the layer it's cast on, s4KzDBsE)
            const l = document.querySelector('[data-ride-shadow] [data-stand-cast]');
            if (!l) return done(false);
            const k = l.getAnimations()[0]?.effect?.getComputedTiming().progress ?? 0;
            if (k < 0.995) return requestAnimationFrame(look);
            for (const x of document.getAnimations()) x.pause();
            done(true);
          };
          look();
        }),
    );
    expect(held, 'held at the end of the close').toBe(true);
    const riding = await ink(a, clip);
    await a.evaluate(() => {
      for (const x of document.getAnimations()) x.play();
    });
    await expect(a.locator('[data-float-card]')).toHaveCount(0, { timeout: 30_000 });
    await expect(a.locator('[data-ride-shadow]')).toHaveCount(0);
    const rest = await ink(a, clip);

    // On its baseline (its letters' bottom row) and as wide (a letter's rounding either way)
    expect(riding.bottom, `riding ${JSON.stringify(riding)} vs row ${JSON.stringify(rest)}`).toBe(
      rest.bottom,
    );
    expect(
      Math.abs(riding.right - rest.right),
      `right edge of the last letter: riding ${JSON.stringify(riding)} vs row ${JSON.stringify(rest)}`,
    ).toBeLessThanOrEqual(1);
    await ctx.close();
  },
);

/** How many of the pixels drawn in `clip` are a link's blue (blue well above red) */
const blue = async (page: Page, clip: { x: number; y: number; width: number; height: number }) => {
  const png = await page.screenshot({ clip });
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2]! - d[i]! > 60) n++;
    return n;
  }, png.toString('base64'));
};

// The row's title drawn over the card as the close ends (FloatTaskCard `rowTwin`) took the title's
// letter fill as read, its colour: its links were drawn in it, white in the dark, for a frame
// before the row showed them blue again (1dO0UXcw).
test(
  'desktop: a closing card hands over its title’s link in the link’s colour',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({
      ...withMotion,
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
    });
    await ctx.addInitScript(() => {
      localStorage.setItem('ensydo:task-details', '"inline"');
      localStorage.setItem('ensydo:animation-speed', '"0.05"');
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-title-handoff-link-${Date.now()}`, async (s) => {
      s.open(
        await s.list('Reading', {
          tasks: ['Bread', 'Read https://example.com/some/page today', 'Butter'],
        }),
      );
    });
    const row = tasks(a).filter({ hasText: 'example.com' }).first();
    const link = row.getByTestId('title-link');
    await expect(link).toBeVisible();
    const l = (await link.boundingBox())!;
    const clip = { x: l.x - 2, y: l.y - 2, width: l.width + 4, height: l.height + 6 };
    await row.getByTestId('task-title').click({ position: { x: 5, y: 5 } });
    await expect(a.locator('[data-float-card] [data-detail-title]')).toBeVisible();
    await expect(a.locator('[data-ride-shadow]')).toHaveCount(0, { timeout: 30_000 });

    await a.keyboard.press('Escape');
    // Held where the row's title stands in for the card's: its twin shown over the card
    const held = await a.evaluate(
      () =>
        new Promise<boolean>((done) => {
          const look = () => {
            // (The row title's carrier: the card's title may have one too)
            const twin = [...document.querySelectorAll<HTMLElement>('[data-ride-twins]')].find(
              (c) => c.querySelector('a'),
            );
            if (!document.querySelector('[data-float-card]')) return done(false);
            if (!twin || getComputedStyle(twin).opacity !== '1') return requestAnimationFrame(look);
            for (const x of document.getAnimations()) x.pause();
            done(true);
          };
          look();
        }),
    );
    expect(held, 'held on the row title’s twin').toBe(true);
    const riding = await blue(a, clip);
    await a.evaluate(() => {
      for (const x of document.getAnimations()) x.play();
    });
    await expect(a.locator('[data-float-card]')).toHaveCount(0, { timeout: 30_000 });
    await expect(a.locator('[data-ride-twins]')).toHaveCount(0);
    const rest = await blue(a, clip);
    expect(rest, 'the row’s link is drawn blue').toBeGreaterThan(50);
    expect(riding, `blue pixels: ${riding} handing over, ${rest} at rest`).toBeGreaterThan(
      rest / 2,
    );
    await ctx.close();
  },
);
