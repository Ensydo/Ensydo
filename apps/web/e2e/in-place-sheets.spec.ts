import { expect, type Page } from '@playwright/test';
import { addTask, settled, setUp, syncNow, tasks, test } from './helpers';

/**
 * Phones: the sheets a task open in place opens (⋯, its Activity, When, Move to) cover the
 * bottom of the screen whole (a short one floats inset like every phone sheet, A32), drawn over the card, not cut off by it or under its description
 * (F0RPFlqQ: Activity was clipped to the card's left half and drawn into its text).
 */

/** The newest open sheet's box and what's drawn at points inside it. */
const sheetCheck = (page: Page) =>
  page.evaluate(() => {
    const sheets = [...document.querySelectorAll<HTMLElement>('[data-sheet]')];
    const sheet = sheets.at(-1)!;
    const box = sheet.getBoundingClientRect();
    const bad: string[] = [];
    // A grid of points inside it (in from its rounded corners): each must hit the sheet.
    for (const fx of [0.05, 0.25, 0.5, 0.75, 0.95])
      for (const fy of [0.08, 0.3, 0.5, 0.7, 0.92]) {
        const x = box.left + box.width * fx;
        const y = box.top + box.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !sheet.contains(hit))
          bad.push(
            `${Math.round(x)},${Math.round(y)}: ${hit?.outerHTML.slice(0, 80) ?? 'nothing'}`,
          );
      }
    // No ancestor clips or positions it: it's portaled to the body.
    let clipped = '';
    for (let el = sheet.parentElement; el && el !== document.body; el = el.parentElement)
      clipped ||= el.tagName + '.' + el.className;
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      bad,
      inBody: !clipped,
      clipped,
      vw: innerWidth,
      vh: innerHeight,
    };
  });

/** The sheet's grip row, taken from a screenshot: one even fill right across it (no gap). */
async function gripRowPixels(page: Page) {
  const s = await sheetCheck(page);
  const shot = await page.screenshot({
    clip: { x: 0, y: Math.max(0, s.box.y + 4), width: s.vw, height: 6 },
  });
  return page.evaluate(
    async ({ png, x0, x1 }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      // The sheet's own fill, 12 px in (glass: the popover colour over the shaded page)
      const row = Math.floor(img.height / 2);
      const scale = img.width / innerWidth;
      const [r, gg, b] = g.getImageData(Math.round((x0 + 12) * scale), row, 1, 1).data;
      // Columns 12 px in from both edges, every 10 px, skipping the grip in the middle.
      const off: number[] = [];
      const d = g.getImageData(0, row, img.width, 1).data;
      for (let x = x0 + 12; x < x1 - 12; x += 10) {
        if (Math.abs(x - (x0 + x1) / 2) < 40) continue;
        const i = Math.round(x * scale) * 4;
        const diff = Math.abs(d[i]! - r!) + Math.abs(d[i + 1]! - gg!) + Math.abs(d[i + 2]! - b!);
        if (diff > 24) off.push(x);
      }
      return off;
    },
    { png: shot.toString('base64'), x0: s.box.x, x1: s.box.x + s.box.width },
  );
}

async function expectWhole(page: Page, name: string, shots: string) {
  // Slid in and resting.
  await expect
    .poll(async () => {
      const a = (await sheetCheck(page)).box.y;
      await page.waitForTimeout(150);
      return Math.abs((await sheetCheck(page)).box.y - a);
    })
    .toBeLessThan(1);
  const s = await sheetCheck(page);
  await page.screenshot({ path: test.info().outputPath(`${shots}-${name}.png`) });
  expect(s.clipped, `${name}: inside the page, not the card`).toBe('');
  // Edge to edge, or (a sheet that ends short) floating: inset evenly from the sides and the bottom.
  expect(s.box.x, `${name}: left edge`).toBeGreaterThanOrEqual(0);
  expect(s.box.x, `${name}: inset`).toBeLessThan(40);
  expect(s.box.width, `${name}: width`).toBeCloseTo(s.vw - 2 * s.box.x, 0);
  expect(s.box.y, `${name}: top`).toBeGreaterThanOrEqual(0);
  expect(s.vh - (s.box.y + s.box.height), `${name}: bottom`).toBeLessThan(40);
  expect(s.vh - (s.box.y + s.box.height), `${name}: bottom`).toBeGreaterThanOrEqual(0);
  expect(s.bad, `${name}: drawn over by something`).toEqual([]);
  expect(await gripRowPixels(page), `${name}: its fill across the screen`).toEqual([]);
}

const close = async (page: Page) => {
  const n = await page.locator('[data-sheet]').count();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-sheet]')).toHaveCount(n - 1);
};

// (Light only: where the sheets sit doesn't depend on the theme.)
for (const scheme of ['light'] as ('light' | 'dark')[]) {
  test(
    `phone, open in place: its sheets cover the screen's bottom whole (${scheme})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        hasTouch: true,
        viewport: { width: 1280, height: 800 },
        colorScheme: scheme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-inplace-sheets-${Date.now()}`);
      await a.evaluate(() => {
        localStorage.setItem('ensydo:phone-details', '"inline"');
        localStorage.setItem('ensydo:task-details', '"inline"');
      });
      await a.reload();
      await addTask(a, 'Long one');
      // Some history for Activity: the description written (desktop), synced.
      await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
      const desk = a.getByTestId('inline-detail').filter({ visible: true });
      await desk
        .getByLabel('Description')
        .fill(Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the description`).join('\n'));
      await syncNow(a);

      await a.setViewportSize({ width: 390, height: 844 });
      await settled(a);
      if (!(await a.getByTestId('inline-detail').filter({ visible: true }).count()))
        await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
      await expect(a.getByTestId('inline-detail').filter({ visible: true })).toBeVisible();
      await settled(a);

      await a
        .getByTestId('inline-detail')
        .filter({ visible: true })
        .getByTestId('detail-more')
        .click();
      await expectWhole(a, 'more', scheme);
      await a.getByTestId('more-expand').click();
      await a.getByTestId('more-activity').click();
      await expect(a.getByTestId('task-activity')).toBeVisible();
      await expectWhole(a, 'activity', scheme);
      await close(a);

      await a
        .getByTestId('inline-detail')
        .filter({ visible: true })
        .getByTestId('detail-place')
        .click();
      await expectWhole(a, 'move', scheme);
      await close(a);

      await a
        .getByTestId('inline-detail')
        .filter({ visible: true })
        .getByRole('button', { name: 'When', exact: true })
        .click();
      await expectWhole(a, 'when', scheme);
      await close(a);
      await ctx.close();
    },
  );
}
