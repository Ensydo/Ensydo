import { expect, type Locator, type Page } from '@playwright/test';
import { fromMore, setUp, tasks, test, touchAgain } from './helpers';

/**
 * The islands' surfaces (BOuZt1bm; routes/islands.css) without the faults users saw: a comment
 * field the task panel's text showed through (HzcFgYm6), bands of another colour in a card's
 * bottom row or under the task sheet's title row (8a2GPLCW). The material itself (colour,
 * shadow, corners) is a chosen design: the visual gate's screenshots show it.
 * Light and dark, full Chromium (pixels).
 */

// Full Chromium: pixels (the headless shell draws blurs its own way)
test.use({ channel: 'chromium' });

const many = Array.from({ length: 30 }, (_, i) => ({
  title: `Task ${i + 1}`,
  section: i > 3 ? 'Later' : undefined,
}));

for (const theme of ['light', 'dark'] as const) {
  test(
    `desktop, ${theme}: the task panel's comment field is solid while writing (HzcFgYm6)`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-islands-materials-c-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { sections: ['Later'], tasks: many }));
      });
      await expect(a.locator('html')).toHaveAttribute('data-islands', '');
      // Writing a comment, its field stays at the bottom of what scrolls, solid: what's under it
      // doesn't show through (it was see-through in the task panel)
      await tasks(a).filter({ hasText: 'Task 3' }).first().click();
      const panel = a.getByTestId('detail-panel');
      await expect(panel).toBeVisible();
      const bar = panel.getByTestId('comment-bar');
      await fromMore(a, 'add-comment');
      await bar.getByLabel('Add a comment').click();
      await expect(bar).toHaveAttribute('data-sticky-bottom');
      await expect
        .poll(() =>
          bar.evaluate(
            (e) => +(/\/ ([\d.]+)\)$/.exec(getComputedStyle(e).backgroundColor)?.[1] ?? 1),
          ),
        )
        .toBe(1);
      await ctx.close();
    },
  );
}

/** What paints a band of its own inside `el`: wide parts painting the page's colour */
const bands = (page: Page, el: Locator) =>
  page
    .evaluate(() => getComputedStyle(document.body).backgroundColor)
    .then((bg) =>
      el.evaluate(
        (e, bg) =>
          [...e.querySelectorAll<HTMLElement>('*')]
            .filter((x) => x.offsetWidth > 200 && getComputedStyle(x).backgroundColor === bg)
            .map((x) => x.getAttribute('data-testid') ?? x.className),
        bg,
      ),
    );
/** The colour drawn at (x, y) in the viewport: the mean of a 6 × 6 px patch, [r, g, b] */
const drawn = async (page: Page, x: number, y: number) => {
  const png = await page.screenshot({ clip: { x: x - 3, y: y - 3, width: 6, height: 6 } });
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += d[i + k]!;
    return sum.map((v) => Math.round(v / (d.length / 4)));
  }, png.toString('base64'));
};
/**
 * A card's bottom row (solid, over what scrolls under it) is its band (fIfRS3I6): one colour from
 * the card's left edge to its right, the row's cover and the band's own shade alike, nothing of
 * another material. Polled: the shade under the card comes with it.
 */
const oneBand = async (page: Page, card: Locator, name: string) => {
  const box = (await card.boundingBox())!;
  const band = (await card.locator('[data-place-band]').last().boundingBox())!;
  await expect
    .poll(
      async () => {
        const y = band.y + band.height - 5;
        const left = await drawn(page, box.x + 4, y);
        const right = await drawn(page, box.x + box.width - 4, y);
        return Math.max(...left.map((v, i) => Math.abs(v - right[i]!)));
      },
      { message: `${name}: its band at the left edge against the right` },
    )
    // (The rows blurred behind the card move it a few levels; a band of another material was ~20)
    .toBeLessThanOrEqual(6);
};
for (const theme of ['light', 'dark'] as const) {
  test(
    `phone, ${theme}: an open task's card and a new task's card draw their bottom row as one band (8a2GPLCW)`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 390, height: 800 },
        colorScheme: theme,
      });
      await ctx.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
      const a = await ctx.newPage();
      await setUp(a, `e2e-islands-materials-pc-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { sections: ['Later'], tasks: many }));
      });
      await touchAgain(a);
      await expect(a.locator('html')).toHaveAttribute('data-islands', '');
      await expect(a.locator('html')).toHaveAttribute('data-glass-phone', '');

      // The card open in place: its bottom row is one band, no parts of another material
      await tasks(a).filter({ hasText: 'Task 3' }).first().tap();
      const card = a.getByTestId('inline-detail');
      await expect(card).toBeVisible();
      await oneBand(a, card, 'task card');
      await a.goBack();
      await expect(card).toBeHidden();

      // A new task's card: the same surface
      await a.getByRole('button', { name: 'Add a task' }).click();
      const draft = a.getByTestId('new-task-card');
      await expect(draft.getByLabel('Title')).toBeFocused();
      await oneBand(a, draft, 'new-task card');
      await a.keyboard.press('Escape');
      await expect(draft).toHaveCount(0);

      await ctx.close();
    },
  );

  test(
    `phone, ${theme}: the task sheet's title row draws no band (8a2GPLCW)`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 390, height: 800 },
        colorScheme: theme,
      });
      // (Settings › Task details: sheet)
      await ctx.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"sheet"'));
      const a = await ctx.newPage();
      await setUp(a, `e2e-islands-materials-ps-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { sections: ['Later'], tasks: many }));
      });
      await touchAgain(a);
      await expect(a.locator('html')).toHaveAttribute('data-glass-phone', '');
      await tasks(a).filter({ hasText: 'Task 3' }).first().tap();
      const sheet = a.getByTestId('task-sheet');
      await expect(sheet).toBeVisible();
      expect(await bands(a, sheet)).toEqual([]);
      // (At rest: with reduced motion it and its shade fade in)
      await expect
        .poll(() =>
          sheet.evaluate(
            (e) =>
              [e, e.previousElementSibling!].flatMap((x) => x.getAnimations({ subtree: true }))
                .length,
          ),
        )
        .toBe(0);
      // Drawn: its title row (stuck over what scrolls) the colour of the sheet below it, no band
      const row = (await sheet.getByTestId('detail-title-row').boundingBox())!;
      const sb = (await sheet.boundingBox())!;
      await expect
        .poll(
          async () => {
            const got = await drawn(a, sb.x + sb.width - 10, row.y + row.height / 2);
            const below = await drawn(a, sb.x + sb.width - 10, row.y + row.height + 12);
            return Math.max(...got.map((v, i) => Math.abs(v - below[i]!)));
          },
          { message: 'task sheet title row against the sheet below it' },
        )
        .toBeLessThanOrEqual(3);
      await ctx.close();
    },
  );
}
