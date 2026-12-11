import { expect, type Locator, type Page } from '@playwright/test';
import { settled, setUp, tasks, test, touchAgain } from './helpers';

/**
 * A task card scrolled down folds its title into a line at its top (card-folded-title), with the
 * task's box beside it. That box is the row's own (Lfeebvja: the collapsed title section in an inline task had the wrong checkbox color and
 * style for done): a done task's was a solid blue square without a tick, where its row has the grey filled
 * box with one. Pixels of the folded line's box against the row's, done and open with a priority,
 * phone and desktop (a narrow window: the phone layout's card), light and dark.
 */

type Px = { w: number; h: number; d: number[] };

/**
 * A box's pixels (RGB) at the page's scale (or those of `clip`, in the viewport). Cut at its
 * device pixels: the card rests on whole device pixels, so at 2x its line's box can start half a
 * CSS px down, where a screenshot of the element takes whole CSS px and one row more.
 */
const pixels = async (
  page: Page,
  el: Locator,
  clip?: { x: number; y: number; width: number; height: number },
): Promise<Px> => {
  const r = clip ?? (await el.boundingBox())!;
  const shot = {
    x: Math.floor(r.x),
    y: Math.floor(r.y),
    width: Math.ceil(r.x + r.width) - Math.floor(r.x),
    height: Math.ceil(r.y + r.height) - Math.floor(r.y),
  };
  const png = (await page.screenshot({ animations: 'disabled', clip: shot })).toString('base64');
  return page.evaluate(
    async ({ png, r, shot }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const k = img.width / shot.width;
      const [x, y] = [Math.round((r.x - shot.x) * k), Math.round((r.y - shot.y) * k)];
      const [w, h] = [Math.round(r.width * k), Math.round(r.height * k)];
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      return { w, h, d: [...g.getImageData(x, y, w, h).data] };
    },
    { png, r, shot },
  );
};

/** The pixel at a point in the 16 px box's own px */
const at = (p: Px, x: number, y: number) => {
  const k = p.w / 16;
  const i = (Math.min(p.h - 1, Math.floor(y * k)) * p.w + Math.min(p.w - 1, Math.floor(x * k))) * 4;
  return [p.d[i]!, p.d[i + 1]!, p.d[i + 2]!];
};
const dist = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/**
 * Spots that tell the boxes apart: the edge (middle of the left side), the fill (inside, off the
 * tick) and the tick's corner (lucide's check, 12 px in the 16 px box: its bend at 6.5, 10.5)
 */
const SPOTS = {
  edge: [1, 8],
  fill: [12, 12],
  'fill (top left)': [4, 4],
  tick: [6.5, 10.5],
} as const;

const same = (where: string, row: Px, folded: Px) => {
  expect(folded.w, `${where}: as wide as the row's`).toBe(row.w);
  expect(folded.h, `${where}: as high as the row's`).toBe(row.h);
  for (const [name, [x, y]] of Object.entries(SPOTS))
    expect(
      dist(at(folded, x, y), at(row, x, y)),
      `${where}, ${name}: row ${at(row, x, y)}, folded ${at(folded, x, y)}`,
    ).toBeLessThan(20);
};

const LONG = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the notes.`).join('\n\n');
const now = new Date().toISOString();

for (const theme of ['light', 'dark'] as const)
  for (const phone of [false, true])
    test(`${phone ? 'phone' : 'desktop'}, ${theme}: a card's folded title has its row's box, done and open`, async ({
      browser,
    }) => {
      const ctx = await browser.newContext({
        ...(phone
          ? {
              hasTouch: true,
              isMobile: true,
              deviceScaleFactor: 3,
              viewport: { width: 390, height: 800 },
            }
          : // The folded line is the phone layout's (under 640 px): a desktop browser, mouse
            // and all, in a narrow window
            { deviceScaleFactor: 2, viewport: { width: 560, height: 800 } }),
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      // The card over the row (in place), not the side panel or the sheet.
      await a.addInitScript(() => {
        localStorage.setItem('ensydo:phone-details', '"inline"');
        localStorage.setItem('ensydo:task-details', '"inline"');
      });
      await setUp(a, `e2e-folded-box-${phone ? 'p' : 'd'}-${theme}-${Date.now()}`, async (s) =>
        s.open(
          await s.list('Move', {
            tasks: [
              { title: 'Urgent open', priority: 3, body: LONG },
              { title: 'Urgent done', priority: 3, body: LONG, completedAt: now },
            ],
          }),
        ),
      );
      if (phone) await touchAgain(a);
      if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
      const row = (title: string) => tasks(a).filter({ hasText: title });
      const card = a.getByTestId('inline-detail');
      // Done tasks shown in the list (the Completed chip)
      const completed = a.getByRole('button', { name: /^Completed/ });
      if (phone) await completed.tap();
      else await completed.click();

      for (const title of ['Urgent done', 'Urgent open']) {
        const box = row(title).getByRole('checkbox');
        await expect(box).toHaveAttribute(
          'data-state',
          title.endsWith('done') ? 'checked' : 'unchecked',
        );
        await settled(a);

        const text = row(title).getByTestId('task-title');
        if (phone) await text.tap();
        else await text.click();
        await expect(card.getByLabel('Title')).toHaveValue(title);
        // Opened with a mouse, the caret is in the title, and the folded line never shows while
        // it's written in: left first, to read down the notes.
        if (!phone) {
          await expect(card.getByLabel('Title')).toBeFocused();
          await card.getByLabel('Title').blur();
        }
        const folded = card.getByTestId('card-folded-title');
        await expect(folded).toBeHidden();
        await card.getByTestId('inline-scroll').evaluate((el) => (el.scrollTop = 400));
        await expect(folded).toBeVisible();
        await settled(a);
        // Its box: the line's first part
        const mark = folded.locator(':scope > span').first();
        const inCard = await pixels(a, mark);
        // The line is on the card's glass (1zhq5Z4q). A box's fill is see-through (a priority's
        // tint, a done box's grey), so the row's is judged on the colour drawn right above the box,
        // once the card is gone (the shade dims the list while it's open).
        const lb = (await folded.boundingBox())!;
        const mb = (await mark.boundingBox())!;
        // (Right above the box, in the line's top padding: the glass under it varies)
        const beside = await pixels(a, mark, {
          x: mb.x + mb.width / 2 - 3,
          y: lb.y + 2,
          width: 6,
          height: 4,
        });
        const surface = `rgb(${at(beside, 0, 0).join(' ')})`;

        if (phone) await a.goBack();
        else await a.keyboard.press('Escape');
        await expect(card).toHaveCount(0);
        await row(title).evaluate((e, bg) => (e.style.background = bg), surface);
        await settled(a);
        same(title, await pixels(a, box), inCard);
        await row(title).evaluate((e) => (e.style.background = ''));
      }
      await ctx.close();
    });
