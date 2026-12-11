/**
 * A task open in place on a phone stands out as a new task's card does (NpyqZe4r): the rows around it step back the same way, and its own row comes back whole
 * as the card closes into it. And its checkbox is whole all the way while the card opens and
 * closes: it rides in from its row's, a little further left, and the card's scroller cut its left
 * edge (the "white background" over it).
 *
 * Pixels, full Chromium, phone, light and dark. The checkbox is checked with the card's
 * animations held at points of its opening and closing (what the compositor draws then).
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ ...PHONE, channel: 'chromium' });

/** Every animation started with `animate()` from now on, in `window.zzAnims` */
function recordAnimations() {
  const w = window as unknown as { zzAnims: Animation[] };
  w.zzAnims = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const a = animate.apply(this, args);
    w.zzAnims.push(a);
    return a;
  };
}

/** Animations started from index `from` on, held `f` of the way through */
const hold = (page: Page, from: number, f: number) =>
  page.evaluate(
    ([from, f]) => {
      for (const a of (window as unknown as { zzAnims: Animation[] }).zzAnims.slice(from)) {
        const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
        a.pause();
        a.currentTime = end * f;
      }
    },
    [from, f],
  );
const release = (page: Page) =>
  page.evaluate(() => {
    for (const a of (window as unknown as { zzAnims: Animation[] }).zzAnims)
      if (a.playState === 'paused') a.play();
  });
const started = (page: Page) =>
  page.evaluate(() => (window as unknown as { zzAnims: Animation[] }).zzAnims.length);

/** The list scrolled to its end, at once, and staying there (rows laid out as they come in sight) */
async function toEnd(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const list = document
          .querySelector('main [data-testid=section-tasks]')
          ?.closest<HTMLElement>('.overflow-y-auto');
        if (!list) return false;
        list.scrollTo({ top: list.scrollHeight, behavior: 'instant' });
        return list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
      }),
    )
    .toBe(true);
}

/** Until nothing moves (finite animations and transitions alike), then two frames more */
async function settled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity,
            ).length,
      ),
    )
    .toBe(0);
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

/** Luminance 0–255 of each pixel of a screenshot of `box` (CSS px, one pixel each) */
async function luma(page: Page, box: { x: number; y: number; width: number; height: number }) {
  const png = await page.screenshot({ clip: box, scale: 'css' });
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    const rows: number[][] = [];
    for (let y = 0; y < img.height; y++) {
      const row: number[] = [];
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        row.push(0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!);
      }
      rows.push(row);
    }
    return rows;
  }, png.toString('base64'));
}

/** How strongly something is drawn in `rows` (columns `x0`…`x1`): its lightest pixel less its darkest */
function contrast(rows: number[][], x0 = 0, x1 = Infinity) {
  let lo = 255;
  let hi = 0;
  for (const row of rows)
    for (let x = Math.max(0, x0); x < Math.min(row.length, x1); x++) {
      lo = Math.min(lo, row[x]!);
      hi = Math.max(hi, row[x]!);
    }
  return hi - lo;
}

/**
 * The card's checkbox as drawn now: how strongly its left edge shows against its right one (1:
 * the same; a box cut on its left, its left a strip of the card's surface: near 0)
 */
async function checkboxSides(page: Page) {
  const r = await page
    .locator('[data-float-card] [data-slot=checkbox]')
    .first()
    .evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { x: b.left, y: b.top, width: b.width, height: b.height };
    });
  const x = Math.floor(r.x) - 1;
  const box = {
    x,
    y: Math.floor(r.y) - 1,
    width: Math.ceil(r.width) + 3,
    height: Math.ceil(r.height) + 3,
  };
  const rows = await luma(page, box);
  const w = rows[0]!.length;
  // (The rows just inside its top and bottom border: the sides alone, no corner.)
  const mid = rows.slice(Math.round(rows.length * 0.3), Math.round(rows.length * 0.7));
  const left = contrast(mid, 0, 4);
  const right = contrast(mid, w - 4, w);
  return { left, right, ratio: left / Math.max(1, right) };
}

/** How strongly a row's title is drawn (dimmed rows: less) */
async function titleInk(row: Locator) {
  const b = (await row.getByTestId('task-title').first().boundingBox())!;
  const rows = await luma(row.page(), {
    x: Math.floor(b.x),
    y: Math.floor(b.y),
    width: Math.ceil(b.width),
    height: Math.ceil(b.height),
  });
  return contrast(rows);
}

const row = (page: Page, title: string) =>
  page.locator('main [data-testid=task]').filter({ hasText: title }).first();

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: a task open in place stands out as a new one does, its checkbox whole`, async ({
    page,
  }) => {
    const stage = await openStage(page, 'phone-new', { theme, init: recordAnimations });
    const other = row(page, 'Bananas');
    const own = row(page, 'Oat milk');
    await settled(page);
    const base = await titleInk(other);
    const ownBase = await titleInk(own);

    // Opening: its checkbox whole on every frame held.
    let from = await started(page);
    await stage.act('open');
    await expect.poll(() => started(page)).toBeGreaterThan(from);
    for (const f of [0, 0.1, 0.25, 0.5]) {
      await hold(page, from, f);
      const s = await checkboxSides(page);
      expect(s.ratio, `opening, ${f}: left ${s.left} right ${s.right}`).toBeGreaterThan(0.6);
    }
    await release(page);
    await settled(page);
    // The rows around it stepped back.
    const opened = await titleInk(other);

    // Closing (Back): the same, down into its row.
    from = await started(page);
    await stage.act('close-back');
    await expect.poll(() => started(page)).toBeGreaterThan(from);
    for (const f of [0.5, 0.75, 0.9, 0.97]) {
      await hold(page, from, f);
      if (!(await page.locator('[data-float-card] [data-slot=checkbox]').count())) break;
      const s = await checkboxSides(page);
      expect(s.ratio, `closing, ${f}: left ${s.left} right ${s.right}`).toBeGreaterThan(0.6);
    }
    await release(page);
    await settled(page);
    // Its row and the others whole again.
    expect(await titleInk(own)).toBeGreaterThan(ownBase * 0.9);
    expect(await titleInk(other)).toBeGreaterThan(base * 0.9);

    // A new task's card: the rows step back as far. (The list scrolls to where it's written: a
    // row in sight then, against itself once that card has gone.) The list at its end first: from
    // its top, where it's written is out of sight, and + writes it in a card floating over the
    // page instead, the list still (HsQVRTru, 18c88913).
    await toEnd(page);
    await stage.act('new');
    await settled(page);
    const near = await page
      .locator('main [data-testid=task]:not([data-float-card] *)')
      .evaluateAll(
        (els) =>
          els
            .map(
              (e) =>
                [
                  e.querySelector('[data-testid=task-title]')?.textContent ?? '',
                  e.getBoundingClientRect().top,
                ] as const,
            )
            .find(([t, top]) => t && top > 200 && top < 600)?.[0],
      );
    expect(near).toBeTruthy();
    const nearRow = row(page, near!);
    const added = await titleInk(nearRow);
    await stage.act('close-back');
    await settled(page);
    const addedBase = await titleInk(nearRow);
    const dimOpen = opened / base;
    const dimNew = added / addedBase;
    expect(dimNew, `new task: ${added} of ${addedBase}`).toBeLessThan(0.7);
    expect(dimOpen, `open in place: ${opened} of ${base}`).toBeLessThan(0.7);
    expect(Math.abs(dimOpen - dimNew), `open ${dimOpen}, new ${dimNew}`).toBeLessThan(0.08);
  });
}
