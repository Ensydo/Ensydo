/**
 * A floating sheet changing its height keeps its skin on every frame (part of `pnpm motion:check`;
 * x4sgm7GV: the shadow temporarily disappeared and there were other artifacts at the borders).
 * While its frame slides (clipResize), its fill, edges and shadow were the frame's, which the sheet
 * cut off: the shadow went for the whole slide, the top edge jumped by the sheet's padding, and
 * its edges' colours eased out where the edge had been. And getting shorter, the rows at the top
 * glided down from above their scroller, which cut New routine's title off for half the glide.
 *
 * In New routine on a phone, light and dark (its shadow is darker), Chore and then Do (rows go,
 * rows come), frame by frame as the compositor sends them (CDP screencast, full Chromium):
 *
 * - **shadow:** a strip beside the sheet's left edge and one under its bottom, where only its
 *   shadow falls on the page, which stays put: as dark on every frame as at rest.
 * - **edge** (light): its top edge only moves towards where it ends, and on every frame, for 14 px
 *   down from it, nothing of the page shows inside the sheet.
 * - **cut off:** no row gliding in it is cut by a scroller it's in (read on each frame's main
 *   thread, where the glides are where they're drawn).
 */
import { expect, test, type CDPSession, type Page } from './fixtures';
import { perform, touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium' });

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

for (const theme of ['light', 'dark'] as const)
  test(`a floating sheet keeps its shadow, edges and rows while its height changes (${theme})`, async ({
    browser,
  }) => {
    test.setTimeout(3 * 60_000);
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const stage = await openStage(page, 'phone-routine-resize', {
      rest: 0,
      setup: true,
      theme,
      init: touchOnlyPhone,
    });
    await perform(page, (await stage.gesture('routine-new'))!, true);
    await page.evaluate(() => window.motionStage!.settled());
    const cdp = await stage.cdp();
    const decoder = await (
      await browser.newContext({ viewport: PHONE.viewport, deviceScaleFactor: 1 })
    ).newPage();
    const found: string[] = [];
    // Chore takes How much away (shorter), Do brings it back (taller).
    for (const step of ['shorter', 'taller']) {
      const before = await sheetBox(page);
      const gesture = await stage.gesture('routine-kind');
      expect(gesture, `${step}: Chore / Do in the sheet`).toBeTruthy();
      await watchCuts(page);
      const frames = await record(page, cdp, () => perform(page, gesture!, true));
      const cuts = await page.evaluate(() => (window as { x4Cuts?: string[] }).x4Cuts ?? []);
      await page.evaluate(() => window.motionStage!.settled());
      const after = await sheetBox(page);
      expect(Math.abs(after.y - before.y), `${step}: the sheet's height changes`).toBeGreaterThan(
        20,
      );
      expect(frames.length, `${step}: frames recorded`).toBeGreaterThan(5);
      // Beside the left edge, over what's sheet all along; under the bottom, inside the corners.
      const top = Math.max(before.y, after.y);
      const side = { x: before.x - 4, y: top + 40, w: 3, h: before.y + before.h - 60 - (top + 40) };
      const below = { x: before.x + 40, y: before.y + before.h + 1, w: before.w - 80, h: 4 };
      const shades = await readFrames(decoder, frames, side, below, before, after);
      const rest = shades[0]!;
      // (The edge is found by the fill against the page: in the dark theme they're about as dark.)
      const light = theme === 'light';
      for (const [i, s] of shades.entries()) {
        if (Math.abs(s.side - rest.side) > 1.5)
          found.push(`${step}: frame ${i} (${s.t} ms) beside it ${rest.side} → ${s.side}`);
        if (Math.abs(s.below - rest.below) > 1.5)
          found.push(`${step}: frame ${i} (${s.t} ms) under it ${rest.below} → ${s.below}`);
        if (s.gap && light)
          found.push(`${step}: frame ${i} (${s.t} ms) the page shows inside, ${s.gap}`);
      }
      // Its top edge only ever on its way to where it ends: the frame's edge had been drawn a
      // padding lower, so it jumped down as the slide began and back up as it ended.
      const way = Math.sign(after.y - before.y);
      for (const [i, s] of light ? shades.entries() : []) {
        const was = shades[i - 1]?.edge;
        if (was === undefined || Number.isNaN(s.edge) || Number.isNaN(was)) continue;
        if ((s.edge - was) * way < -1)
          found.push(`${step}: frame ${i} (${s.t} ms) its top edge went back, ${was} → ${s.edge}`);
      }
      for (const c of cuts) found.push(`${step}: ${c}`);
    }
    await decoder.context().close();
    await context.close();
    expect(errors, 'errors on the page').toEqual([]);
    expect(found, 'the sheet while its height changes').toEqual([]);
  });

/** The sheet's box where it rests */
async function sheetBox(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const r = document.querySelector('[data-sheet]')!.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
}

/**
 * Notes on each frame, until the motion's over, the gliding rows (sheet-pages.ts's `GLIDES`) that a
 * scroller around them cuts off: one that holds all it has (they show whole at rest).
 */
async function watchCuts(page: Page) {
  await page.evaluate(() => {
    const w = window as { x4Cuts?: string[] };
    w.x4Cuts = [];
    const sheet = document.querySelector('[data-sheet]')!;
    const t0 = performance.now();
    const frame = () => {
      const t = Math.round(performance.now() - t0);
      for (const el of sheet.querySelectorAll<HTMLElement>(
        '[data-glide], [data-sheet-panel] > *, [data-sheet-panel] > * > *',
      )) {
        if (!el.getClientRects().length || el.closest('[aria-hidden=true]')) continue;
        const r = el.getBoundingClientRect();
        for (let p = el.parentElement; p && p !== sheet; p = p.parentElement) {
          if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
          if (p.scrollHeight > p.clientHeight + 1) continue;
          const c = p.getBoundingClientRect();
          const cut = Math.max(c.top - r.top, r.bottom - c.bottom);
          if (cut > 1) {
            const what = el.textContent?.trim().slice(0, 20) || el.tagName.toLowerCase();
            w.x4Cuts!.push(`${t} ms: "${what}" cut off by ${Math.round(cut)} px`);
          }
        }
      }
      if (performance.now() - t0 < 900) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

/** The frames the compositor sends while `act` runs and a second after */
async function record(page: Page, cdp: CDPSession, act: () => Promise<unknown>) {
  const frames: { t: number; data: string }[] = [];
  const onFrame = (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on('Page.screencastFrame', onFrame);
  await cdp.send('Page.startScreencast', {
    format: 'png',
    everyNthFrame: 1,
    maxWidth: PHONE.viewport.width,
    maxHeight: PHONE.viewport.height,
  });
  await act();
  await page.waitForTimeout(1000);
  await cdp.send('Page.stopScreencast');
  cdp.off('Page.screencastFrame', onFrame);
  return frames.toSorted((a, b) => a.t - b.t);
}

/**
 * Each frame's mean brightness in the two strips, and where the page shows inside the sheet: down a
 * column from its top edge (the first row as bright as its fill), a row of the page again
 * before the sheet's first content (its handle's row).
 */
async function readFrames(
  decoder: Page,
  frames: { t: number; data: string }[],
  side: Box,
  below: Box,
  before: Box,
  after: Box,
) {
  const t0 = frames[0]?.t ?? 0;
  // (Read from the first frame, the one at rest.)
  await decoder.evaluate(() => delete (window as { x4Fill?: number }).x4Fill);
  const out: { t: number; side: number; below: number; gap: string; edge: number }[] = [];
  for (const f of frames) {
    const r = await decoder.evaluate(
      async ([data, side, below, before, after]) => {
        const img = await createImageBitmap(
          await (await fetch(`data:image/png;base64,${data}`)).blob(),
        );
        const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const s = img.width / innerWidth;
        const luma = (px: Uint8ClampedArray, k: number) =>
          px[k]! * 0.299 + px[k + 1]! * 0.587 + px[k + 2]! * 0.114;
        const mean = (b: typeof side) => {
          const px = ctx.getImageData(
            Math.round(b.x * s),
            Math.round(b.y * s),
            Math.max(1, Math.round(b.w * s)),
            Math.max(1, Math.round(b.h * s)),
          ).data;
          let sum = 0;
          for (let k = 0; k < px.length; k += 4) sum += luma(px, k);
          return Math.round((sum / (px.length / 4)) * 10) / 10;
        };
        // A column three quarters in, clear of the handle and the title: the page above the edge,
        // the fill for 14 px under it (the sheet's padding and its handle's row).
        const x = Math.round((before.x + (before.w * 3) / 4) * s);
        const from = Math.round((Math.min(before.y, after.y) - 30) * s);
        const to = Math.round((Math.max(before.y, after.y) + 14) * s);
        const col = ctx.getImageData(x, from, 1, to - from).data;
        // (Its fill: on the first frame, at rest, in its padding under its top edge.)
        const fill =
          (window as { x4Fill?: number }).x4Fill ??
          ((window as { x4Fill?: number }).x4Fill = luma(
            ctx.getImageData(x, Math.round((before.y + 4) * s), 1, 1).data,
            0,
          ));
        let gap = '';
        let edge = -1;
        for (let k = 0; k < col.length / 4; k++) {
          const l = luma(col, k * 4);
          if (edge >= 0 && k > edge + 14 * s) break;
          if (edge < 0 && Math.abs(l - fill) < 3) edge = k;
          else if (edge >= 0 && Math.abs(l - fill) >= 3) {
            gap = `${Math.round((from + k) / s)} px down (${Math.round(l)}, the fill ${Math.round(fill)})`;
            break;
          }
        }
        return {
          side: mean(side),
          below: mean(below),
          gap,
          edge: edge < 0 ? NaN : Math.round(((from + edge) / s) * 10) / 10,
        };
      },
      [f.data, side, below, before, after] as const,
    );
    out.push({ t: Math.round(f.t - t0), ...r });
  }
  return out;
}
