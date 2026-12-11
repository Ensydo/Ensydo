/**
 * A card in place opens out of its row and closes back into it with its title scaled between the
 * row's size and its own: on the ride's first and last frames that title must look like the one
 * it takes over from, or hands over to (the row's at rest, the card's at rest), not only stand
 * where it does. The user saw the title "make a small size jump at both ends" (card-title-jump):
 * what a scale can't carry from one size to the other (letter spacing set in em, a font's optical
 * size cut per size, features) is drawn by a twin of the title at rest at each end (ride.ts
 * `handover`).
 *
 * What the eye sees: the task's title painted pure red, full Chromium at a Pixel 7's density
 * (2.625×) and a desktop's (1×, 1.25×, 1.5×), every animation crawling (running, so the compositor draws
 * it from its raster, as a person sees it; a paused one is drawn as at rest) on the ride's first
 * frame and on its last, and the red's centre, spread, edges and amount compared with the title at
 * rest at that end. With the app's type, and with letter spacing set in em on everything (a
 * tracked font: it was an absolute spacing that replaced the title's own, 2–3 px wider on the
 * row's end, and the card's title 2 px wider until the ride ended). Where the card's scaled
 * title was drawn there, its letters came out 2–9 % heavier or lighter and up to half a pixel off
 * (card-title-raster): the ride's ends are twins of the title at rest there (ride.ts `handover`).
 */
import { expect, test, type Page } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { closeScreens, screenAt } from './screen';
import { openStage } from './stage';

const IDS = ['path-phone-one', 'path-desktop-one'];
const ONLY = process.env.MOTION_ONLY?.split(',');
/** The app's own type, and letter spacing in em on every element (as a tracked font sets it) */
const TYPES = {
  own: '',
  tracked: ':where(body, body *) { letter-spacing: -0.01em; }',
  // A row drawing its title smaller than its own style says (its first line's, which no copy of
  // the title takes on): no twin of it can be drawn as it is, the card's title scales to it.
  // The user's card title rested 6 % wider than its row's and stepped to it as the row showed
  // (Brave on Linux at 1.25x with the font lab's Inter 4.1, card-title-jump): scaled by the font
  // sizes' ratio, not to the row's title as drawn.
  unlike: '[data-testid=task] :has(> [data-testid=task-title])::first-line { font-size: 94%; }',
} as const;
/** How far apart the two may be: centres in CSS px, spreads and the amount of red as parts */
const NEAR = { cx: 0.2, cy: 0.2, spread: 0.005, mass: 0.01 };
/**
 * Where no twin can be drawn as the row's title (the `unlike` type), the card's scaled title
 * draws that end, from its raster: its letters' shapes and weight are its own (hinted at its own
 * size: at 1x 8 % shorter letters as wide), its line isn't. It starts where the row's does and
 * is as wide (a device px), on its middle (half a device px); the user's rested 6 % wider and
 * 2 px higher.
 */
const LINE = (dpr: number) => ({ left: 1.02 / dpr, cy: 0.55 / dpr });
/** Screens' densities: a Pixel 7's; a desktop at 100 %, 125 % and 150 % */
const DPRS = {
  phone: process.env.TITLE_DPR?.split(',').map(Number) ?? [2.625],
  desktop: process.env.TITLE_DPR?.split(',').map(Number) ?? [1, 1.25, 1.5],
};
/**
 * How fast the animations run while a frame is looked at: crawling, not paused. A paused animation
 * is drawn by the main thread at its own size; only a running one is drawn by the compositor, from
 * its raster (what a person sees: card-title-raster). TITLE_PAUSED=1 pauses them instead.
 */
const CRAWL = process.env.TITLE_PAUSED ? 0 : 1e-6;

// (Grey-scale letters everywhere: a screen that draws LCD letters draws them only on still layers
// it knows are opaque, never on one that moves or fades, so a twin can't have them; card-title-raster.)
const GREY = ['--disable-lcd-text'];

test.afterEach(closeScreens);

for (const id of IDS)
  for (const [type, css] of Object.entries(TYPES))
    for (const dpr of DPRS[id.includes('phone') ? 'phone' : 'desktop']) {
      const scenario = ALL_SCENARIOS.find((s) => s.id === id);
      if (!scenario || (ONLY && !ONLY.includes(id))) continue;
      test(`title at the ride's ends as at rest: ${id}, ${type} type, ${dpr}x`, async ({
        baseURL,
        launchOptions,
      }) => {
        const phone = scenario.viewport === 'phone';
        const { page } = await screenAt(dpr, {
          phone,
          baseURL,
          args: GREY,
          launch: launchOptions,
        });
        // Every animation to one time of the ride (`to` of its title's end): its parts' own ends
        // differ (a twin's window ends early), and each at its own end is a frame that never shows.
        await page.addInitScript(() => {
          (window as unknown as { at: (min: number, to: (end: number) => number) => void }).at = (
            min,
            to,
          ) => {
            const title = document.querySelector('[data-moving-title]');
            const ends = (title?.getAnimations() ?? [])
              .map((a) => a.effect?.getComputedTiming().endTime)
              .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
            const t = Math.max(min, to(Math.max(...ends)));
            for (const a of document.getAnimations()) a.currentTime = t;
          };
        });
        if (css)
          await page.addInitScript((css) => {
            const add = () =>
              document.head.append(
                Object.assign(document.createElement('style'), { textContent: css }),
              );
            if (document.head) add();
            else document.addEventListener('DOMContentLoaded', add);
          }, css);
        const stage = await openStage(page, id, {
          setup: true,
          ...(phone ? { init: touchOnlyPhone } : {}),
        });
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(dpr);
        await paint(page, scenario.task!.slice(0, 20));
        // A band around the row's title, wide enough for the card's
        const band = await page.evaluate(() => {
          const r = document.querySelector('[data-ink]')!.getBoundingClientRect();
          return { x: Math.floor(r.left - 8), y: Math.floor(r.top - 14), width: 280, height: 52 };
        });
        const found: string[] = [];
        const compare = (name: string, a: Ink, b: Ink) => {
          const off: string[] = [];
          // (Against the row's title as drawn: no twin of it there)
          if (type === 'unlike' && name.endsWith('its row at rest')) {
            const near = LINE(dpr);
            if (Math.abs(a.left - b.left) > near.left) off.push(`left ${a.left} → ${b.left}`);
            if (Math.abs(a.cy - b.cy) > near.cy) off.push(`centre y ${a.cy} → ${b.cy}`);
            if (Math.abs(a.width - b.width) > 1.02 / dpr) off.push(`width ${a.width} → ${b.width}`);
            if (off.length) found.push(`${name}: ${off.join(', ')}`);
            return;
          }
          if (Math.abs(a.cx - b.cx) > NEAR.cx) off.push(`centre x ${a.cx} → ${b.cx}`);
          if (Math.abs(a.cy - b.cy) > NEAR.cy) off.push(`centre y ${a.cy} → ${b.cy}`);
          // (Its edges at half a pixel's red: a column of device pixels either way)
          if (Math.abs(a.width - b.width) > 1.02 / dpr) off.push(`width ${a.width} → ${b.width}`);
          if (Math.abs(a.m / b.m - 1) > NEAR.mass) off.push(`ink ${a.m} → ${b.m}`);
          if (Math.abs(a.sdx / b.sdx - 1) > NEAR.spread) off.push(`spread x ${a.sdx} → ${b.sdx}`);
          if (Math.abs(a.sdy / b.sdy - 1) > NEAR.spread * 2)
            off.push(`spread y ${a.sdy} → ${b.sdy}`);
          if (process.env.TITLE_LOG)
            console.log(
              `${id} ${type} ${dpr}x ${name}: dcx ${(b.cx - a.cx).toFixed(3)} dcy ${(b.cy - a.cy).toFixed(3)} width ${(b.width - a.width).toFixed(3)} sdx ${((b.sdx / a.sdx - 1) * 100).toFixed(2)}% sdy ${((b.sdy / a.sdy - 1) * 100).toFixed(2)}% mass ${((b.m / a.m - 1) * 100).toFixed(2)}%`,
            );
          if (off.length) found.push(`${name}: ${off.join(', ')}`);
        };
        const row = await ink(page, band);
        // Open: from the row's title; close (Back on a phone, Escape on a desktop): into it
        for (const action of ['open', phone ? 'close-back' : 'close-escape'] as const) {
          if (action !== 'open' && phone)
            await page.waitForFunction(() => window.motionStage!.entered(), null, {
              timeout: 10_000,
            });
          const gesture = await stage.gesture(action);
          expect(gesture, `${action} on ${id}`).not.toBeNull();
          const card = action === 'open' ? null : await ink(page, band);
          await pauseAtStart(page);
          await perform(page, gesture!, stage.phone);
          await page.waitForFunction(() => (window as { inkPaused?: boolean }).inkPaused, null, {
            timeout: 10_000,
          });
          const first = await ink(page, band);
          await page.evaluate(() => at(0.5, (end) => end - 0.5));
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
          const last = await ink(page, band);
          await page.evaluate(() => {
            for (const a of document.getAnimations()) {
              a.playbackRate = 1;
              a.play();
            }
          });
          await stage.settled();
          await page.waitForTimeout(300);
          const rest = await ink(page, band);
          if (action === 'open') {
            compare('opening, its first frame against its row at rest', row, first);
            compare("opening, its last frame against the card's at rest", rest, last);
          } else {
            compare("closing, its first frame against the card's at rest", card!, first);
            compare('closing, its last frame against its row at rest', row, last);
            compare('closed, against its row before', row, rest);
          }
        }
        // Closed halfway through opening: the close goes on from the title as it's drawn there,
        // not from the card's own at rest.
        const open = await stage.gesture('open');
        await pauseAtStart(page);
        await perform(page, open!, stage.phone);
        await page.waitForFunction(() => (window as { inkPaused?: boolean }).inkPaused, null, {
          timeout: 10_000,
        });
        await page.evaluate(() => at(0, (end) => end / 2));
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const halfway = await ink(page, band);
        if (phone)
          await page.waitForFunction(() => window.motionStage!.entered(), null, {
            timeout: 10_000,
          });
        const close = await stage.gesture(phone ? 'close-back' : 'close-escape');
        await pauseAtStart(page);
        await perform(page, close!, stage.phone);
        await page.waitForFunction(() => (window as { inkPaused?: boolean }).inkPaused, null, {
          timeout: 10_000,
        });
        compare(
          'closing halfway through opening, its first frame against the open as drawn',
          halfway,
          await ink(page, band),
        );
        await page.evaluate(() => {
          for (const a of document.getAnimations()) {
            a.playbackRate = 1;
            a.play();
          }
        });
        await stage.settled();
        expect(found, `${id}, ${type} type: the title`).toEqual([]);
      });
    }

/**
 * The title (row's and card's) pure red, every other text and icon (a red date, a flag), the
 * checkboxes (a red priority one on the next row, in the band, was counted as the title's first
 * letters: a 1.5 device px "step" opening with the font lab's list, card-title-jump) and the
 * row's light and the card's glow out of sight
 */
async function paint(page: Page, title: string) {
  await page.addStyleTag({
    content: `[data-ink], [data-ink] * { color: rgb(255 0 0) !important; -webkit-text-fill-color: rgb(255 0 0) !important; caret-color: transparent !important; }
    [data-close-glow], .row-flash { display: none !important; }
    [data-slot=checkbox], [data-slot=note-mark] { opacity: 0 !important; }
    body *:not([data-ink], [data-ink] *) { color: transparent !important; -webkit-text-fill-color: transparent !important; fill: transparent !important; stroke: transparent !important; }`,
  });
  await page.evaluate((title) => {
    const mark = () => {
      for (const el of document.querySelectorAll<HTMLElement>(
        '[data-testid=task-title], [data-detail-title], [data-ride-title]',
      )) {
        const t = (el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? '')).trim();
        if (t.startsWith(title)) el.dataset.ink = '';
      }
    };
    mark();
    new MutationObserver(mark).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, title);
}

declare function at(min: number, to: (end: number) => number): void;

/** Every animation crawling (or paused) at its start once the title rides (`data-moving-title`) */
async function pauseAtStart(page: Page) {
  await page.evaluate((crawl) => {
    const w = window as { inkPaused?: boolean };
    w.inkPaused = false;
    const pause = () => {
      for (const a of document.getAnimations()) {
        if (crawl) a.playbackRate = crawl;
        else a.pause();
        a.currentTime = 0;
      }
    };
    const mo = new MutationObserver(() => {
      if (!document.querySelector('[data-moving-title]')) return;
      mo.disconnect();
      pause();
      // (What starts a frame later, its parts' own, from their start too)
      requestAnimationFrame(() => {
        pause();
        requestAnimationFrame(() => {
          pause();
          w.inkPaused = true;
        });
      });
    });
    mo.observe(document.body, {
      attributes: true,
      subtree: true,
      attributeFilter: ['data-moving-title'],
    });
  }, CRAWL);
}

interface Ink {
  /** Its red, in CSS px² of full red */
  m: number;
  cx: number;
  cy: number;
  sdx: number;
  sdy: number;
  width: number;
  /** Its left edge (half a pixel's red), CSS px */
  left: number;
}

/** The red in `clip`: its centre and spread, and its width (edges at half a pixel's red), CSS px */
async function ink(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip });
  const png = shot.toString('base64');
  const out = await page.evaluate(
    async ({ data, clip }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const s = img.width / clip.width;
      let m = 0,
        sx = 0,
        sy = 0,
        sxx = 0,
        syy = 0;
      const cols = new Float64Array(img.width);
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const k = (y * img.width + x) * 4;
          const r = Math.max(0, (px[k]! - Math.max(px[k + 1]!, px[k + 2]!)) / 255);
          if (r < 0.04) continue;
          m += r;
          sx += r * x;
          sy += r * y;
          sxx += r * x * x;
          syy += r * y * y;
          cols[x] += r;
        }
      if (!m) return null;
      const cx = sx / m;
      const cy = sy / m;
      let left = 0;
      while (left < cols.length && cols[left]! <= 0.5) left++;
      let right = cols.length - 1;
      while (right > 0 && cols[right]! <= 0.5) right--;
      return {
        m: m / s / s,
        cx: cx / s + clip.x,
        cy: cy / s + clip.y,
        sdx: Math.sqrt(sxx / m - cx * cx) / s,
        sdy: Math.sqrt(syy / m - cy * cy) / s,
        width: (right + 1 - left) / s,
        left: left / s + clip.x,
      };
    },
    { data: png, clip },
  );
  expect(out, 'the title in sight').not.toBeNull();
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    m: r(out!.m),
    cx: r(out!.cx),
    cy: r(out!.cy),
    sdx: r(out!.sdx),
    sdy: r(out!.sdy),
    width: r(out!.width),
    left: r(out!.left),
  };
}
