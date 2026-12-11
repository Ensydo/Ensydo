/**
 * A sheet picked in a card of the phone's bar: the search bar in Search (YNMvJjmV; the floating
 * search now, which takes the card's place), Settings
 * in Browse (FLb2zovY: then in Me), your account in Browse (Me's place since the slot bar). The card shrinks back into the bar and the sheet rises, the page shaded all along.
 * On the Android app the card's shade go, the plain page for up to half a
 * second, then the sheet's shade and the sheet: the search waited for the card's history entry to
 * be left (a popstate, slow on a busy phone) before it even started to come. Settings waited the
 * same way.
 *
 * Full Chromium, a phone's viewport, the CPU slowed down 4× and the main thread blocked for 150 ms
 * a little into the motion, light and dark. Every frame the compositor sends (CDP screencast) of
 * the page's top (its header, the last the sheet covers) is compared with the same place before
 * the menu opened: no frame from the tap on the item on may show the page as it was, unshaded.
 * Then Back closes the sheet, leaving no entry behind (the menu's under the sheet's).
 *
 * Results (each frame's distance from the plain page) in motion-results/menu-sheet/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from './fixtures';
import { VIEWPORTS, type MotionAction } from '../src/lib/motion-lab/scenarios';
import { perform } from './perform';
import { openStage, PHONE } from './stage';

const OUT = resolve('motion-results/menu-sheet');
/** The band watched: the page's top, in CSS px (the header and the filter bar) */
const BAND = { y: 8, h: 96 };
/**
 * A frame this close to the plain page (of the menu's shade, 0–1) shows it unshaded. The bare
 * frames were at 0; the light sheet over the band is ~0.28 from it (its field and handle where the
 * header was), the shade fading towards it 0.1–0.25.
 */
const PLAIN = 0.15;

interface Frame {
  t: number;
  data: string;
}

/** The item picked, in which menu, and the sheet it opens */
const CASES: {
  name: string;
  scenario: string;
  menu: MotionAction;
  item: MotionAction;
  sheet: string;
  /** A known bug: the case is expected to fail until it's fixed (then this goes) */
  fails?: string;
}[] = [
  {
    name: 'search',
    scenario: 'phone-search',
    menu: 'menu-go',
    item: 'go-search',
    // (The floating search since 677007459, no sheet: it takes the card's place, its shade the
    // card's in one frame.)
    sheet: 'fs-float',
  },
  {
    name: 'settings',
    scenario: 'phone-settings',
    menu: 'menu-places',
    item: 'browse-settings',
    sheet: 'settings-sheet',
  },
  {
    name: 'account',
    scenario: 'phone-account',
    menu: 'menu-places',
    item: 'browse-account',
    sheet: 'account-sheet',
  },
];

test.use({ channel: 'chromium' });

for (const c of CASES)
  for (const theme of ['light', 'dark'] as const) {
    test(`${c.name} from the bar's menu keeps the page shaded (${theme})`, async ({ browser }) => {
      test.setTimeout(3 * 60_000);
      test.fail(!!c.fails, c.fails);
      const context = await browser.newContext(PHONE);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const stage = await openStage(page, c.scenario, { theme });
      const cdp = await stage.cdp();
      const width = await page.evaluate(() => innerWidth);
      const decoder = await (
        await browser.newContext({ viewport: { width, height: VIEWPORTS.phone.height } })
      ).newPage();

      const frames: Frame[] = [];
      const onFrame = (f: {
        data: string;
        sessionId: number;
        metadata: { timestamp?: number };
      }) => {
        frames.push({ t: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
        void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      };
      cdp.on('Page.screencastFrame', onFrame);
      await cdp.send('Page.startScreencast', {
        format: 'png',
        everyNthFrame: 1,
        maxWidth: VIEWPORTS.phone.width,
        maxHeight: VIEWPORTS.phone.height,
      });
      await page.waitForTimeout(400);
      const plain = frames.at(-1);
      expect(plain, 'a frame of the plain page').toBeDefined();

      await stage.act(c.menu);
      await stage.settled();
      await page.waitForTimeout(400);
      const shaded = frames.at(-1)!;

      const gesture = await stage.gesture(c.item);
      expect(gesture, `${c.item} in the menu`).not.toBeNull();
      const from = frames.length;
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.evaluate(() =>
        setTimeout(() => {
          const until = performance.now() + 150;
          while (performance.now() < until);
        }, 80),
      );
      await perform(page, gesture!, true);
      await page.waitForTimeout(2500);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await cdp.send('Page.stopScreencast');
      cdp.off('Page.screencastFrame', onFrame);
      const opened = await page.evaluate(
        (id) => document.querySelector(`[data-testid=${id}]`) !== null,
        c.sheet,
      );

      const ref = await band(decoder, plain!.data);
      const shade = distance(ref, await band(decoder, shaded.data));
      /** The plain band's mean brightness (a shade darkens a dark page by fewer levels) */
      const pageLevel = ref.reduce((a, b) => a + b, 0) / Math.max(1, ref.length);
      const after = frames.slice(from).toSorted((a, b) => a.t - b.t);
      const t0 = after[0]?.t ?? 0;
      const seen: { t: number; d: number }[] = [];
      for (const f of after)
        seen.push({
          t: Math.round(f.t - t0),
          d: Math.round((distance(ref, await band(decoder, f.data)) / shade) * 100) / 100,
        });
      mkdirSync(OUT, { recursive: true });
      writeFileSync(
        join(OUT, `${c.name}-${theme}.json`),
        JSON.stringify({ shade, page: pageLevel, seen }),
      );
      const bare = seen.filter((s) => s.d < PLAIN);
      for (const [k, f] of after.entries())
        if (seen[k]!.d < PLAIN)
          writeFileSync(
            join(OUT, `${c.name}-${theme}-plain-${k}.png`),
            Buffer.from(f.data, 'base64'),
          );

      // Back: the sheet goes and the page is as before.
      await stage.act('close-back');
      await stage.settled();
      await page.waitForTimeout(300);
      const closed = await page.evaluate(
        (id) => document.querySelector(`[data-testid=${id}]`) === null,
        c.sheet,
      );
      // No entry left behind (the menu's, under the sheet's): Back would seem to do nothing.
      const left = await stage.gesture('close-back');
      await context.close();

      // (Of the page's own brightness: the same shade takes fewer levels off a dark page, ~30 % of
      // the dark page's ~30, ~10 % of the light one's ~245; the bare frames read 0.)
      expect(shade, 'the menu shades the page').toBeGreaterThan(Math.max(4, 0.06 * pageLevel));
      expect(opened, 'the sheet opened').toBe(true);
      expect(
        bare.map((s) => `${s.t} ms: ${s.d}`),
        `frames of the plain page between the menu and the sheet (of the shade: ${seen.map((s) => s.d).join(' ')})`,
      ).toEqual([]);
      expect(closed, 'Back closed the sheet').toBe(true);
      expect(left, 'a sheet’s history entry left after Back').toBeNull();
      expect(errors, 'errors on the page').toEqual([]);
    });
  }

/** The band's brightness per pixel (0–255) in a screencast frame */
async function band(decoder: Page, data: string): Promise<number[]> {
  return decoder.evaluate(
    async ([data, b]) => {
      const img = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
      );
      const canvas = new OffscreenCanvas(img.width, img.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const s = img.width / innerWidth;
      const px = ctx.getImageData(0, Math.round(b.y * s), img.width, Math.round(b.h * s)).data;
      const out: number[] = [];
      for (let k = 0; k < px.length; k += 4)
        out.push(px[k]! * 0.299 + px[k + 1]! * 0.587 + px[k + 2]! * 0.114);
      return out;
    },
    [data, BAND] as const,
  );
}

/** How far apart two bands are: the mean difference of their pixels */
function distance(a: number[], b: number[]) {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let k = 0; k < n; k++) sum += Math.abs(a[k]! - b[k]!);
  return sum / Math.max(1, n);
}
