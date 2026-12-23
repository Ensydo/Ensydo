import { writeFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, tasks, test, touchAgain } from './helpers';

/**
 * An open task's title row stays legible over the details scrolled under it (AisYoJxu: the task title within the sidebar needs a way less transparent background, the text
 * must not just overlap). Pixels, light and dark, phone and desktop.
 */

// (Blur painted as on a screen: headless Chromium's software path skips it otherwise.)
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

const body = Array.from(
  { length: 60 },
  (_, i) => `Line ${i + 1}: words that run the whole width of the panel, dark on light.`,
).join('\n\n');

const frames = (page: Page, n = 4) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

/** A screenshot of a box, and each of its pixels' green channel, 0..1 */
const shot = async (page: Page, clip: { x: number; y: number; width: number; height: number }) => {
  const picture = await page.screenshot({ clip, scale: 'css' });
  const green = await page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    const out: number[] = [];
    for (let j = 0; j < d.length; j += 4) out.push(d[j + 1]! / 255);
    return out;
  }, picture.toString('base64'));
  return { picture, green };
};

/** The share of the title row's pixels the details may change */
const LIMIT = 0.003;

/**
 * How much of the details scrolled under the title row shows in it: the share of the row's pixels
 * that change when the details are hidden (the row's own title, buttons and caret don't change)
 */
const bleed = async (page: Page, row: Locator) => {
  // The title's caret blinks: no focus in the row while its pixels are compared.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await frames(page);
  const box = (await row.boundingBox())!;
  const clip = { x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2 };
  const withText = await shot(page, clip);
  await row.evaluate((r) => {
    (r.nextElementSibling as HTMLElement).style.visibility = 'hidden';
  });
  await frames(page);
  const without = await shot(page, clip);
  await row.evaluate((r) => {
    (r.nextElementSibling as HTMLElement).style.visibility = '';
  });
  let moved = 0;
  for (let i = 0; i < withText.green.length; i++)
    if (Math.abs(withText.green[i]! - without.green[i]!) > 0.08) moved++;
  const share = moved / withText.green.length;
  // Too much: both pictures go to the test's results, they show what it was.
  if (share >= LIMIT)
    for (const [name, { picture }] of Object.entries({ withText, without }))
      await writeFile(test.info().outputPath(`title-row-${name}.png`), picture);
  return share;
};

/**
 * Without the sheet's own scroll indicator (SheetScrollIndicator): it lies over the row's right edge
 * and fades out after a scroll, so it was in one of the two pictures `bleed` compares and not in
 * the other.
 */
const noScrollIndicator = (page: Page) =>
  page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('[data-testid=sheet-scroll-indicator] { display: none !important; }');
    document.adoptedStyleSheets.push(sheet);
  });

/** Scrolls the open task's details so its text lies under the title row */
const scrollUnder = async (page: Page, row: Locator) => {
  await row.evaluate((r) => {
    let s: HTMLElement | null = r.parentElement;
    while (s && !/(auto|scroll)/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
    s!.scrollTop = 400;
  });
  await frames(page, 6);
  // Text right under the row's box: the row really covers the details there
  const covered = await row.evaluate((r) => {
    const b = r.getBoundingClientRect();
    const under = r.nextElementSibling!.getBoundingClientRect();
    return under.top < b.top;
  });
  expect(covered, 'details scrolled under the title row').toBe(true);
};

for (const theme of ['light', 'dark'] as const) {
  test(
    `desktop, ${theme}: the task panel's title row hides what scrolls under it`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-title-legible-d-${theme}-${Date.now()}`, async (s) => {
        s.open(
          await s.list('Long', {
            tasks: [{ title: 'Read me', body }, ...Array.from({ length: 30 }, (_, i) => `T ${i}`)],
          }),
        );
      });
      await expect(a.locator('html')).toHaveAttribute('data-glass', '');
      if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
      const panel = a.getByTestId('detail-panel');

      await tasks(a).filter({ hasText: 'Read me' }).first().click();
      const row = panel.getByTestId('detail-title-row');
      await expect(row).toBeVisible();
      await expect(panel.getByText('Line 30:')).toBeAttached();
      await scrollUnder(a, row);
      expect(await bleed(a, row), 'details showing in the title row').toBeLessThan(LIMIT);
      await ctx.close();
    },
  );

  test(
    `phone, ${theme}: the task card's title row hides what scrolls under it`,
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
      await setUp(a, `e2e-title-legible-p-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { tasks: [{ title: 'Read me', body }, 'Other'] }));
      });
      await touchAgain(a);
      await expect(a.locator('html')).toHaveAttribute('data-glass', '');
      await noScrollIndicator(a);
      await tasks(a).filter({ hasText: 'Read me' }).first().tap();
      const row = a.getByTestId('detail-title-row').filter({ visible: true }).first();
      await expect(row).toBeVisible();
      await expect(a.getByText('Line 30:').first()).toBeAttached();
      // (Opened half way: pulled up all the way, its details scroll.)
      const sheet = a.locator('[data-sheet]').filter({ has: row });
      await expect(sheet).toHaveAttribute('data-half');
      await sheet.evaluate((el) => el.dispatchEvent(new Event('sheetexpand')));
      await expect(sheet).not.toHaveAttribute('data-half');
      await scrollUnder(a, row);
      expect(await bleed(a, row), 'details showing in the title row').toBeLessThan(LIMIT);
      await ctx.close();
    },
  );
}
