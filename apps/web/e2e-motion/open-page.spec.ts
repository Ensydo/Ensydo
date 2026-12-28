/**
 * Part of `pnpm motion:check`: the page around a task that opens, in pixels (CDP screencast, full
 * Chromium, light and dark).
 *
 * - The habits step back with the rows while a task's card is open on a phone (gSNpy43O): they
 *   kept full strength once (only rows with `data-near` dimmed, which habit rows never get). The
 *   page behind is a little darker under the list's veil (QMapSEmm; it wasn't shaded, O9icEPVO).
 * - I's new task floating over the page darkens it gradually (4rpwDCgb): its scrim was there at
 *   once, the page went dark in one frame.
 * - …and its card opens over that scrim, in its own colour all along (rkxoYMdZ): raised for its
 *   motion (edgeLayer), it opened under it, dark, and lit up in one frame as the motion ended.
 */
import { expect, test, type CDPSession, type Page } from './fixtures';
import { VIEWPORTS } from '../src/lib/motion-lab/scenarios';
import { MOTION } from '../src/lib/motion/tokens';
import { perform } from './perform';
import { DESKTOP, openStage, PHONE } from './stage';

test.use({ channel: 'chromium' });

type Box = { x: number; y: number; width: number; height: number };
type Frame = { t: number; data: string };

/** Screencast frames from now until the function this returns is called */
async function screencast(cdp: CDPSession, size: { width: number; height: number }) {
  const frames: Frame[] = [];
  const onFrame = (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on('Page.screencastFrame', onFrame);
  await cdp.send('Page.startScreencast', {
    format: 'png',
    maxWidth: size.width,
    maxHeight: size.height,
  });
  return async () => {
    // A page at rest sends one frame when the screencast starts; a busy runner may take longer
    // than the caller waited (release 0.650.0: none in 200 ms, Nc2xH7sO).
    await expect.poll(() => frames.length, { message: 'a screencast frame' }).toBeGreaterThan(0);
    await cdp.send('Page.stopScreencast');
    cdp.off('Page.screencastFrame', onFrame);
    return frames;
  };
}

/** Luminance (0–255) of a box of a frame: its mean, darkest and lightest pixel */
async function luma(decoder: Page, data: string, b: Box, width: number) {
  return decoder.evaluate(
    async ([data, b, width]) => {
      const img = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
      );
      const canvas = new OffscreenCanvas(img.width, img.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const s = img.width / width;
      const px = ctx.getImageData(
        Math.round(b.x * s),
        Math.round(b.y * s),
        Math.round(b.width * s),
        Math.round(b.height * s),
      ).data;
      let sum = 0;
      let min = 255;
      let max = 0;
      for (let k = 0; k < px.length; k += 4) {
        const l = px[k]! * 0.299 + px[k + 1]! * 0.587 + px[k + 2]! * 0.114;
        sum += l;
        min = Math.min(min, l);
        max = Math.max(max, l);
      }
      return { mean: sum / (px.length / 4), min, max };
    },
    [data, b, width] as const,
  );
}

test.describe('phone', () => {
  test.use(PHONE);

  for (const theme of ['light', 'dark'] as const) {
    test(`the habits step back as the rows do while a task is open, on the page's ground (${theme})`, async ({
      page,
    }) => {
      const stage = await openStage(page, 'phone-habits-stuck', { theme });
      const cdp = await stage.cdp();
      const decoder = await page.context().browser()!.newPage({ viewport: VIEWPORTS.phone });
      /** The line of the `i`th element with `testId`, where it is at the time (the list steps back
       * as the card opens) */
      const shot = async (testId: string, i: number) => {
        const r = (await page.getByTestId(testId).nth(i).boundingBox())!;
        const box = { x: 40, y: r.y + 4, width: 200, height: r.height - 8 };
        const stop = await screencast(cdp, VIEWPORTS.phone);
        await page.waitForTimeout(200);
        const frames = await stop();
        return luma(decoder, frames.at(-1)!.data, box, VIEWPORTS.phone.width);
      };
      await stage.act('open');
      await stage.settled();
      await page.waitForTimeout(500);
      await expect(page.getByTestId('float-scrim')).toBeVisible();
      // One of each in sight under the scrim: not under the card (it rises over what's above its
      // row) nor under the habits' sticky heading or the header (the scrim covers those too: the
      // first habit, behind the heading, once passed this as the same pixels with and without a
      // task open, AlLflFcu).
      const pick = (testId: string) =>
        page.evaluate((testId) => {
          const scrim = document.querySelector<HTMLElement>('[data-testid=float-scrim]')!;
          return [...document.querySelectorAll(`[data-testid=${testId}]`)].findIndex((h) => {
            // (A row under the pointer stays forward: FloatCards' :hover)
            if (h.matches('[data-selected], :hover, [data-float-card] *')) return false;
            const r = h.getBoundingClientRect();
            // (Clear of the header's pill: drawn over the list's veil, its edge in the strip
            // showed the page's ground unshaded, QMapSEmm)
            const pill = document.querySelector('[data-page-top] header');
            const below = (pill?.getBoundingClientRect().bottom ?? 0) + 8;
            if (r.top < below || r.bottom > innerHeight) return false;
            const y = r.top + r.height / 2;
            const at = [40, 140, 240].map((x) => document.elementFromPoint(x, y));
            if (!at.every((el) => el === scrim)) return false;
            scrim.style.pointerEvents = 'none';
            const under = [40, 140, 240].map((x) => document.elementFromPoint(x, y));
            scrim.style.pointerEvents = '';
            return under.every((el) => el && h.contains(el));
          });
        }, testId);
      const habit = await pick('list-habit');
      const row = await pick('task');
      expect(habit, 'a habit in sight under the scrim').toBeGreaterThanOrEqual(0);
      expect(row, 'a task row in sight under the scrim').toBeGreaterThanOrEqual(0);
      const habitShaded = await shot('list-habit', habit);
      const rowShaded = await shot('task', row);
      await stage.act('close-back');
      await stage.settled();
      await page.waitForTimeout(500);
      const habitOpen = await shot('list-habit', habit);
      const rowOpen = await shot('task', row);
      await decoder.close();
      // The habits step back with the rows (gSNpy43O): their letters against their ground fade by
      // as much as a task row's (NpyqZe4r: the same look and timing)...
      const contrast = (l: { min: number; max: number }) => l.max - l.min;
      // (Text in both strips, or the shares below are noise)
      expect(contrast(habitOpen), "the habit's strip holds its name").toBeGreaterThan(60);
      expect(contrast(rowOpen), "the row's strip holds its title").toBeGreaterThan(60);
      const share = (shaded: { min: number; max: number }, open: { min: number; max: number }) =>
        contrast(shaded) / contrast(open);
      expect(
        Math.abs(share(habitShaded, habitOpen) - share(rowShaded, rowOpen)),
        `the habit's contrast ${Math.round(contrast(habitOpen))} → ${Math.round(contrast(habitShaded))}, ` +
          `a row's ${Math.round(contrast(rowOpen))} → ${Math.round(contrast(rowShaded))}`,
      ).toBeLessThanOrEqual(0.1);
      // ...and the page behind a task open in place is a little darker under the list's veil
      // (QMapSEmm): the ground, its lightest pixels in light, its darkest in dark.
      const ground = (l: { min: number; max: number }) => (theme === 'light' ? l.max : l.min);
      expect(
        ground(habitOpen) - ground(habitShaded),
        `its ground ${Math.round(ground(habitOpen))} → ${Math.round(ground(habitShaded))}, darker`,
      ).toBeGreaterThan(2);
    });
  }
});

test.describe('desktop', () => {
  test.use(DESKTOP);

  for (const theme of ['light', 'dark'] as const) {
    test(`I's new task darkens the page gradually (${theme})`, async ({ page }) => {
      const stage = await openStage(page, 'new-inbox', { theme });
      const cdp = await stage.cdp();
      // Page beside the card: its top left, under the sidebar's lists.
      const patch = { x: 340, y: 600, width: 200, height: 120 };
      // The scrim's fade as the app starts it (Svelte plays transitions with element.animate and
      // drops them when done): what's left to judge by when no frame showed it.
      await page.evaluate(() => {
        const w = window as { scrimFade?: number };
        w.scrimFade = 0;
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (this: Element, frames, options) {
          const fades = Array.isArray(frames) && frames.some((f) => 'opacity' in f);
          if (fades && this.getAttribute('data-testid') === 'new-task-scrim') {
            const d = typeof options === 'number' ? options : Number(options?.duration) || 0;
            w.scrimFade = Math.max(w.scrimFade!, d);
          }
          return animate.call(this, frames, options);
        };
      });
      const stop = await screencast(cdp, VIEWPORTS.desktop);
      await page.waitForTimeout(150);
      await perform(page, (await stage.gesture('new-inbox'))!, false);
      await stage.settled();
      await page.waitForTimeout(300);
      const frames = await stop();
      await expect(page.getByTestId('new-task-scrim')).toBeVisible();
      const card = await page.getByTestId('new-task-card').boundingBox();
      expect(card!.y, 'the card clear of the patch').toBeGreaterThan(0);
      expect(
        card!.x > patch.x + patch.width ||
          card!.y > patch.y + patch.height ||
          card!.y + card!.height < patch.y,
        'the card clear of the patch',
      ).toBe(true);
      const decoder = await page.context().browser()!.newPage({ viewport: VIEWPORTS.desktop });
      const means: number[] = [];
      for (const f of frames)
        means.push((await luma(decoder, f.data, patch, VIEWPORTS.desktop.width)).mean);
      const shown = frames.map(
        (f, k) => `${Math.round(f.t - frames[0]!.t)}:${Math.round(means[k]!)}`,
      );
      await decoder.close();
      const light = means[0]!;
      const dark = means.at(-1)!;
      expect(
        light - dark,
        `the page darkened: ${means.map(Math.round).join(', ')}`,
      ).toBeGreaterThan(5);
      // The scrim came in fading (the old one was there at once): all there is to judge by when
      // no frame was drawn during the fade, below.
      const fade = await page.evaluate(() => (window as { scrimFade?: number }).scrimFade);
      expect(fade, 'the scrim fades in (ms)').toBeGreaterThanOrEqual(MOTION.pop / 2);
      // Frames between light and dark (a tenth to nine tenths of the way): the fade (the old
      // page went from one to the other in one frame). Unless no frame was drawn while it went
      // through there (a busy runner stalls, Bz4BVjYq, and its screencast then sends a frame
      // every ~80 ms, timed loosely): from the last light frame to the first dark one longer than
      // most of the (linear) fade.
      const lit = (m: number) => m >= light - (light - dark) / 10;
      const dim = (m: number) => m <= dark + (light - dark) / 10;
      const between = means.filter((m) => !lit(m) && !dim(m));
      const firstDim = means.findIndex(dim);
      if (
        !between.length &&
        firstDim > 0 &&
        lit(means[firstDim - 1]!) &&
        frames[firstDim]!.t - frames[firstDim - 1]!.t > MOTION.pop * 0.8
      )
        test.info().annotations.push({
          type: 'unseen',
          description: `no frame drawn during the fade (ms:luma): ${shown.join(', ')}`,
        });
      else
        expect(
          between.length,
          `frames on the way from light to dark (ms:luma): ${shown.join(', ')}`,
        ).toBeGreaterThan(0);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`I's new task's card opens in its own colour, over the scrim (${theme})`, async ({
      page,
    }) => {
      const stage = await openStage(page, 'new-inbox', { theme });
      const cdp = await stage.cdp();
      // Each frame of the card's opening (the motion runtime's animations on it,
      // lib/motion/runtime/play.ts's id, from the frame they start to their end): what's on top
      // at its padding beside the checkbox, where only its own colour shows, the card or the
      // scrim. (It was a Svelte transition, introstart and introend, before it floated in
      // FloatTaskCard.)
      await page.evaluate(() => {
        const w = window as { cardFrames?: string[]; cardOpened?: boolean };
        w.cardFrames = [];
        new MutationObserver(() => {
          const card = document.querySelector<HTMLElement>('[data-testid=new-task-card]');
          if (!card || card.dataset.watched !== undefined) return;
          card.dataset.watched = '';
          let tries = 0;
          let done = false;
          let watching = false;
          const frame = () => {
            const r = card.getBoundingClientRect();
            const at = document.elementsFromPoint(r.left + 5, r.top + r.height / 2);
            const own = at.findIndex((e) => card.contains(e));
            const scrim = at.findIndex((e) => e.matches('[data-testid=new-task-scrim]'));
            // (Before it's cut open that far, the point isn't the card's yet.)
            if (own >= 0) w.cardFrames!.push(scrim >= 0 && scrim < own ? 'under' : 'over');
            if (!done) requestAnimationFrame(frame);
          };
          const look = () => {
            const anims = card.getAnimations().filter((a) => a.id === 'motion-runtime');
            if (!anims.length) {
              if (++tries < 120) requestAnimationFrame(look);
              return;
            }
            if (!watching) frame();
            watching = true;
            // (One cancelled rejects: then the one that takes its place is waited for, and none
            // coming leaves the card not opened.)
            void Promise.all(anims.map((a) => a.finished)).then(
              () => ((done = true), (w.cardOpened = true)),
              () => ((tries = 0), look()),
            );
          };
          look();
        }).observe(document.body, { childList: true, subtree: true });
      });
      const stop = await screencast(cdp, VIEWPORTS.desktop);
      await page.waitForTimeout(150);
      await perform(page, (await stage.gesture('new-inbox'))!, false);
      await stage.settled();
      await page.waitForTimeout(300);
      const frames = await stop();
      const { cardFrames, cardOpened } = await page.evaluate(() => {
        const w = window as { cardFrames?: string[]; cardOpened?: boolean };
        return { cardFrames: w.cardFrames!, cardOpened: !!w.cardOpened };
      });
      expect(cardOpened, 'the card opened with its motion').toBe(true);
      // Over the scrim in every frame it shows there, as it'll stay: raised for its motion
      // (edgeLayer), it opened under it, dark, and lit up in one frame as the motion ended
      // (rkxoYMdZ). Its pixels while it opens can't tell that apart from a stalled runner's: the
      // screencast drew its opening ~350 ms behind (opening 592 ms: at 476 the page beside it
      // under the whole scrim, the card not drawn yet, white page and white card alike in light;
      // in dark 34 of its 44 for 400 ms on a main build; tZftmnMe). So the order the browser
      // paints them in, every frame, and its pixels once open.
      expect(cardFrames.length, 'frames of its opening with the card there').toBeGreaterThan(0);
      expect(cardFrames, 'over the scrim in each frame of its opening').not.toContain('under');
      // Its own colour over the scrim, once open: lighter than the page beside it under the scrim
      // (as in the test above), light and dark.
      const c = (await page.getByTestId('new-task-card').boundingBox())!;
      const patch = { x: c.x + 3, y: c.y + c.height / 2 - 10, width: 5, height: 20 };
      const beside = { x: 340, y: 600, width: 200, height: 120 };
      expect(
        c.x > beside.x + beside.width ||
          c.y > beside.y + beside.height ||
          c.y + c.height < beside.y,
        'the card clear of the page patch',
      ).toBe(true);
      const decoder = await page.context().browser()!.newPage({ viewport: VIEWPORTS.desktop });
      const first = await luma(decoder, frames[0]!.data, beside, VIEWPORTS.desktop.width);
      const last = frames.at(-1)!.data;
      const card = await luma(decoder, last, patch, VIEWPORTS.desktop.width);
      const under = await luma(decoder, last, beside, VIEWPORTS.desktop.width);
      await decoder.close();
      const shown = `card ${Math.round(card.mean)}, the page ${Math.round(first.mean)} → ${Math.round(under.mean)}`;
      expect(first.mean - under.mean, `the scrim darkened the page: ${shown}`).toBeGreaterThan(5);
      expect(
        card.mean - under.mean,
        `the card in its own colour over the scrim: ${shown}`,
      ).toBeGreaterThan(5);
    });
  }
});
