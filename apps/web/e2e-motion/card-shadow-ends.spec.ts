/**
 * A card's shadow while it rides is a stand-in's (a drop-shadow under a surface cut as the card
 * is, grow-shadow.ts): a clip takes the card's own box-shadow. Where the ride ends opening, the
 * card's own shadow and top highlight take over; where it starts closing, the stand-in takes over
 * from them. The user saw "a pop in the shadow behind the card's top" at the end of opening: in
 * the dark theme at 1x the card's top row was 6/255 brighter on the ride's last frame than at rest,
 * and a faint band showed ~12 px above it (main too).
 *
 * What the eye sees: every text out of sight, every animation crawling (the compositor draws it,
 * as a person sees it), the card's top edge and the 24 px above it, row by row (its mean
 * brightness across the card), on the ride's last frame against the card at rest after it, and
 * the card at rest against the close's first frame. At the screen's own density (`screenAt`).
 */
import { expect, test, type Page } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { closeScreens, screenAt } from './screen';
import { openStage } from './stage';

const IDS = ['path-phone-one', 'path-desktop-one'];
const ONLY = process.env.MOTION_ONLY?.split(',');
const DPRS = {
  phone: process.env.SHADOW_DPR?.split(',').map(Number) ?? [2.625],
  desktop: process.env.SHADOW_DPR?.split(',').map(Number) ?? [1, 1.25],
};
const THEMES = ['light', 'dark'] as const;
/**
 * How far (of 255) a row of the band may differ: the copy of the card's shadow is drawn in a layer
 * of its own, blended a whole 1/255 off the card's own on some rows; the steps were 2–9
 */
const NEAR = Number(process.env.SHADOW_NEAR) || 1.5;
/** CSS px above the card's top, and into it */
const ABOVE = 24;
const INTO = 4;

test.afterEach(closeScreens);

for (const id of IDS)
  for (const theme of THEMES)
    for (const dpr of DPRS[id.includes('phone') ? 'phone' : 'desktop']) {
      const scenario = ALL_SCENARIOS.find((s) => s.id === id);
      if (!scenario || (ONLY && !ONLY.includes(id))) continue;
      test(`the card's shadow hands over unseen at the ride's ends: ${id}, ${theme}, ${dpr}x`, async ({
        baseURL,
        launchOptions,
      }) => {
        const phone = scenario.viewport === 'phone';
        const { page } = await screenAt(dpr, { phone, baseURL, launch: launchOptions });
        const stage = await openStage(page, id, {
          setup: true,
          theme,
          ...(phone ? { init: touchOnlyPhone } : {}),
        });
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(dpr);
        // (No text, nor the row's light: only the surfaces and their shadows)
        await page.addStyleTag({
          content: `*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; text-decoration-color: transparent !important; }
          svg, img, [data-slot=checkbox], [data-slot=note-mark] { visibility: hidden !important; }
          [data-close-glow], .row-flash { display: none !important; }`,
        });
        const found: string[] = [];
        // Opening: its last frame against the card at rest
        const open = await stage.gesture('open');
        expect(open).not.toBeNull();
        await pauseAtStart(page);
        await perform(page, open!, stage.phone);
        await page.waitForFunction(() => (window as { shadowPaused?: boolean }).shadowPaused);
        const end = await rideEnd(page);
        const band = await bandOf(page);
        // (SHADOW_LOG=1: the band's rows near the card's top on the ride's last frames)
        if (process.env.SHADOW_LOG)
          for (const back of [100, 67, 50, 33, 17]) {
            await seek(page, end - back);
            const r = await rows(page, band);
            console.log(
              `FRAMES ${id} ${theme} ${dpr}x ${back} ms before the end: ${r
                .slice(Math.round((ABOVE - 16) * dpr))
                .map((v) => v.toFixed(0))
                .join(' ')}`,
            );
          }
        await seek(page, end - 0.5);
        const last = await rows(page, band);
        await finish(page);
        await stage.settled();
        await page.waitForTimeout(300);
        const rest = await rows(page, band);
        found.push(...compare('open: last frame', last, rest, dpr));
        // Closing: the card at rest against its first frame
        const restNow = await rows(page, await bandOf(page));
        const close = await stage.gesture(phone ? 'close-back' : 'close-escape');
        expect(close).not.toBeNull();
        await pauseAtStart(page);
        await perform(page, close!, stage.phone);
        await page.waitForFunction(() => (window as { shadowPaused?: boolean }).shadowPaused);
        await seek(page, 0.5);
        const first = await rows(page, await bandOf(page));
        found.push(...compare('close: first frame', first, restNow, dpr));
        await finish(page);
        expect(found, `${id}, ${theme}, ${dpr}x`).toEqual([]);
      });
    }

/** The rows (device px) where `a` and `b` differ by more than NEAR, as messages */
function compare(what: string, a: number[], b: number[], dpr: number) {
  let most = 0;
  let at = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > most) [most, at] = [d, i];
  }
  const y = at / dpr - ABOVE;
  console.log(
    `SHADOW ${what}: ${most.toFixed(2)}/255 at ${y.toFixed(2)} px from the card's top (${a[at]?.toFixed(2)} vs ${b[at]?.toFixed(2)})`,
  );
  return most > NEAR
    ? [`${what}: ${most.toFixed(2)}/255 off at ${y.toFixed(2)} px from the card's top`]
    : [];
}

/** The band: the card's top edge, ABOVE px over it to INTO px into it, inside its corners */
async function bandOf(page: Page) {
  return page.evaluate(
    ({ ABOVE, INTO }) => {
      const r = document.querySelector('[data-float-card]')!.getBoundingClientRect();
      const inset = 24;
      return {
        x: Math.round(r.left + inset),
        y: Math.max(0, Math.round(r.top - ABOVE)),
        width: Math.round(r.width - 2 * inset),
        height: ABOVE + INTO,
      };
    },
    { ABOVE, INTO },
  );
}

/** Each device px row's mean brightness (0–255) across `clip` */
async function rows(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip });
  return page.evaluate(
    async ({ data }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const out: number[] = [];
      for (let y = 0; y < img.height; y++) {
        let s = 0;
        for (let x = 0; x < img.width; x++) {
          const k = (y * img.width + x) * 4;
          s += 0.2126 * px[k]! + 0.7152 * px[k + 1]! + 0.0722 * px[k + 2]!;
        }
        out.push(s / img.width);
      }
      return out;
    },
    { data: shot.toString('base64') },
  );
}

/** When the ride's last animation ends, ms */
async function rideEnd(page: Page) {
  return page.evaluate(() => {
    const ends = document
      .getAnimations()
      .map((a) => a.effect?.getComputedTiming().endTime)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    return Math.max(...ends);
  });
}

async function seek(page: Page, t: number) {
  await page.evaluate((t) => {
    for (const a of document.getAnimations()) a.currentTime = t;
  }, t);
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

async function finish(page: Page) {
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      a.playbackRate = 1;
      a.play();
    }
  });
}

/** Every animation crawling from its start once the ride is on (its title marked moving) */
async function pauseAtStart(page: Page) {
  await page.evaluate(() => {
    const w = window as { shadowPaused?: boolean };
    w.shadowPaused = false;
    const pause = () => {
      for (const a of document.getAnimations()) {
        a.playbackRate = 1e-6;
        a.currentTime = 0;
      }
    };
    const mo = new MutationObserver(() => {
      if (!document.querySelector('[data-moving-title]')) return;
      mo.disconnect();
      pause();
      requestAnimationFrame(() => {
        pause();
        requestAnimationFrame(() => {
          pause();
          w.shadowPaused = true;
        });
      });
    });
    mo.observe(document.body, {
      attributes: true,
      subtree: true,
      attributeFilter: ['data-moving-title'],
    });
  });
}
