/**
 * Every letter of the card's title goes in a straight line as the card opens out of its row and
 * closes back into it, on a phone and on a desktop. The user saw on a phone (Android Brave, the
 * font lab's type) that "the title does not move in a straight line" (card-title-jump): its size
 * changed on a stretch of its own while its first line moved on the ride's, so its last letter
 * went 4.6 px back towards its start and then out past it as the title grew. Moved and scaled on
 * one progress (ride.ts `planRide`), every point of it goes straight from where it starts to
 * where it lands; a twin takes over only where the scaled title is drawn as it (`rideWindow`).
 *
 * What the eye sees: the title painted pure red, the rest out of sight, every animation crawling
 * (the compositor draws it) at each 60 Hz frame of the ride, at the screen's own density
 * (`screenAt`); where its first and last letters are (its red's first and last 2 % across, on
 * its middle), and how far each is on a frame from the straight line between where it starts and where it
 * lands (CSS px). TITLE_LOG=1 logs every frame.
 */
import { expect, test, type Page } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { closeScreens, screenAt } from './screen';
import { openStage } from './stage';

/**
 * A short title on both, and a long one on a desktop: a scaled title a fraction of a per cent off
 * its row's width is a fraction of a pixel off at its end on "Call Ana back", under `OFF`, and
 * 1.1 px on a title four times as long. The user saw that one "grow a bit" as a card closed
 * (Brave on Linux at 1.25x, the font lab's letter spacing per text size, -0.0085em on the row's
 * and -0.011em on the card's: the card's title scaled down came out 0.4 % narrower than its row's
 * and stepped out to it as the row showed; red here on that build, 1.1 px at 1x and 1.25x). That
 * spacing was dropped; no type here sets the row's and the card's apart, the long title is what
 * shows a width the scale doesn't carry.
 */
const IDS = ['path-phone-one', 'path-desktop-one', 'path-desktop-two'];
const ONLY = process.env.MOTION_ONLY?.split(',');
/** The app's own type, and letter spacing in em on every element (as a tracked font sets it) */
const TYPES = {
  own: '',
  tracked: ':where(body, body *) { letter-spacing: -0.01em; }',
  // The row's title further in than the card's: its letters go back left as the title grows
  // (the user's font lab list on a phone, its first letter 4.6 px left, its last 3.3 px right)
  inset: '[data-testid=task] :has(> [data-testid=task-title]) { padding-left: 8px; }',
  // Both, the geometry of the font lab's Recommended type over its desktop list (its letter
  // spacing, −0.01em, and its rows' titles further in than the card's; the app's own Inter, not
  // the lab's 4.1): its rows' twins hand over to a title scaled from a size whose letter spacing
  // isn't theirs, and moving left as it grows
  'inset tracked':
    ':where(body, body *) { letter-spacing: -0.01em; } [data-testid=task] :has(> [data-testid=task-title]) { padding-left: 8px; }',
  // The row's title drawn wider or narrower than its size says, the card's not: where letters
  // stand on whole device px (Linux without subpixel positioning: Brave; Chrome's headless shell)
  // each size rounds its letters' advances its own way, up to 2.6 % wider or narrower than the
  // sizes' ratio has it. The user's card title landed 0.4 % narrower than its row's closing and
  // stepped out to it as the row showed ("the title grows at the end", Brave on Linux at 1.25x);
  // scaled across by the sizes' ratio, these landed 1 % off (ride.ts `RideGeometry.across`).
  'wide row': '[data-testid=task] [data-testid=task-title] { letter-spacing: 0.006em; }',
  'narrow row': '[data-testid=task] [data-testid=task-title] { letter-spacing: -0.006em; }',
} as const;
/** Screens' densities: a Pixel 7's and a 3x phone; a desktop at 100 %, 125 % and 150 % */
const DPRS = {
  phone: process.env.TITLE_DPR?.split(',').map(Number) ?? [2.625, 3],
  desktop: process.env.TITLE_DPR?.split(',').map(Number) ?? [1, 1.25, 1.5],
};
/**
 * How far (device px) a letter may be off its straight line on a frame: a scaled layer is drawn
 * up to half a device px off its place, a twin moves by whole device px (ride.ts `handover`).
 * Measured 0.45 at most; its size on a stretch of its own bent it by 1–2 on desktops, 6–7 on
 * phones.
 */
const OFF = Number(process.env.TITLE_OFF) || 1;
/**
 * How far (device px) a frame may move a letter further than the frames beside it: a twin takes
 * over from the scaled title half a device px from its letters at most (ride.ts `MATCH`), each
 * drawn up to half a device px off; measured 1.15 at most. A scaled title landing 0.4–1 % off its
 * row's width stepped 2.3–7 on a long title.
 */
const STEP = Number(process.env.TITLE_STEP) || 1.5;

test.afterEach(closeScreens);

for (const id of IDS)
  for (const [type, css] of Object.entries(TYPES))
    for (const dpr of DPRS[id.includes('phone') ? 'phone' : 'desktop']) {
      const scenario = ALL_SCENARIOS.find((s) => s.id === id);
      if (!scenario || (ONLY && !ONLY.includes(id))) continue;
      if (process.env.TITLE_TYPES && !process.env.TITLE_TYPES.split(',').includes(type)) continue;
      test(`every letter of the title rides in a straight line: ${id}, ${type} type, ${dpr}x`, async ({
        baseURL,
        launchOptions,
      }) => {
        const phone = scenario.viewport === 'phone';
        const { page } = await screenAt(dpr, { phone, baseURL, launch: launchOptions });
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
          theme: 'dark',
          ...(phone ? { init: touchOnlyPhone } : {}),
        });
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(dpr);
        await paint(page, scenario.task!.slice(0, 20));
        const found: string[] = [];
        for (const action of ['open', phone ? 'close-back' : 'close-escape'] as const) {
          if (action !== 'open' && phone)
            await page.waitForFunction(() => window.motionStage!.entered(), null, {
              timeout: 10_000,
            });
          // (A band around the title's line on the row and on the card, as wide as the screen: a
          // card opened in place moves its line a few px, `path-*-one`'s; a title that went further
          // up or down would leave it)
          const band = await page.evaluate(() => {
            const r = document.querySelector('[data-ink]')!.getBoundingClientRect();
            return {
              x: 0,
              y: Math.max(0, Math.floor(r.top - 24)),
              width: innerWidth,
              height: 72,
            };
          });
          const gesture = await stage.gesture(action);
          expect(gesture, action).not.toBeNull();
          await pauseAtStart(page);
          await perform(page, gesture!, stage.phone);
          await page.waitForFunction(() => (window as { inkPaused?: boolean }).inkPaused, null, {
            timeout: 10_000,
          });
          const end = await page.evaluate(() => {
            const ends = [...document.querySelectorAll('[data-moving-title], [data-ride-title]')]
              .flatMap((e) => e.getAnimations())
              .map((a) => a.effect?.getComputedTiming().endTime)
              .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
            return Math.max(...ends);
          });
          expect(end, `${action}: the title rides`).toBeGreaterThan(100);
          const frames: { t: number; l: Letters }[] = [];
          for (let t = 0; t < end + 1000 / 60; t += 1000 / 60) {
            const at = Math.min(t, end - 0.5);
            await page.evaluate((t) => {
              for (const a of document.getAnimations()) a.currentTime = t;
            }, at);
            await page.evaluate(
              () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
            );
            frames.push({ t: at, l: await letters(page, band) });
          }
          await page.evaluate(() => {
            for (const a of document.getAnimations()) {
              a.playbackRate = 1;
              a.play();
            }
          });
          await stage.settled();
          await page.waitForTimeout(300);
          const rest = await letters(page, band);
          for (const k of ['first', 'last'] as const) {
            // No step: no frame moves a letter further than both frames beside it do, by more
            // than STEP (a scaled title landing off its row's and stepping to it as the row's twin
            // takes over goes along its line: off it by nothing). The ride's first frame has
            // none before it; after its last, the title at rest moves no more.
            const at = [...frames.map((f) => f.l[k]), rest[k], rest[k]];
            const moved = at.slice(1).map((p, i) => Math.hypot(p.x - at[i]!.x, p.y - at[i]!.y));
            let step = 0;
            let stepAt = 0;
            for (let i = 1; i < moved.length - 1; i++) {
              const beside = Math.max(moved[i - 1]!, moved[i + 1]!);
              const over = moved[i]! - beside - 0.25 * beside;
              if (over > step) [step, stepAt] = [over, frames[Math.min(i, frames.length - 1)]!.t];
            }
            console.log(
              `STEP ${id} ${type} ${dpr}x ${action} ${k}: ${step.toFixed(2)} px (${(step * dpr).toFixed(2)} device px) past its neighbours at ${stepAt.toFixed(0)} ms`,
            );
            if (step * dpr > STEP)
              found.push(
                `${action}: its ${k} letter steps ${step.toFixed(2)} px further than the frames beside it at ${stepAt.toFixed(0)} ms`,
              );
            // From the ride's first frame to the title at rest where it lands
            const a = frames[0]!.l[k];
            const b = rest[k];
            let most = 0;
            let when = 0;
            for (const { t, l } of frames) {
              const d = offLine(l[k], a, b);
              if (d > most) [most, when] = [d, t];
              if (process.env.TITLE_LOG)
                console.log(
                  `${id} ${type} ${dpr}x ${action} t=${t.toFixed(1)} ${k} ${l[k].x.toFixed(2)},${l[k].y.toFixed(2)} off ${d.toFixed(2)}`,
                );
            }
            console.log(
              `PATH ${id} ${type} ${dpr}x ${action} ${k}: from ${fmt(a)} to ${fmt(b)}, most off its line ${most.toFixed(2)} px (${(most * dpr).toFixed(2)} device px) at ${when.toFixed(0)} ms`,
            );
            if (most * dpr > OFF)
              found.push(
                `${action}: its ${k} letter ${most.toFixed(2)} px off its straight line at ${when.toFixed(0)} ms`,
              );
          }
        }
        expect(found, `${id}, ${type} type, ${dpr}x: the title's path`).toEqual([]);
      });
    }

const fmt = (p: Point) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;

/** How far `p` is from the segment from `a` to `b`, px */
function offLine(p: Point, a: Point, b: Point) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len = dx * dx + dy * dy;
  const u = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

/**
 * The title pure red and the rest out of sight: its row's details, the glow, and checkboxes too (a
 * red priority checkbox on the next row, in the band, was counted as the title's first letters:
 * a 1.5 device px "step" opening with the font lab's list, card-title-jump)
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

async function pauseAtStart(page: Page) {
  await page.evaluate(() => {
    const w = window as { inkPaused?: boolean };
    w.inkPaused = false;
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
          w.inkPaused = true;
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

interface Point {
  x: number;
  y: number;
}
interface Letters {
  first: Point;
  last: Point;
}

/**
 * Two points of the red's line in `clip` (the band holds the title's first line): where its first
 * and last 2 % of red are, across, on its middle (its red's centre), CSS px. A scale moves them as
 * it moves the letters (letters told apart by the gaps between them ran together at 1x).
 */
async function letters(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip });
  const out = await page.evaluate(
    async ({ data, clip, EDGE }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const s = img.width / clip.width;
      const red = (x: number, y: number) => {
        const k = (y * img.width + x) * 4;
        const r = Math.max(0, (px[k]! - Math.max(px[k + 1]!, px[k + 2]!)) / 255);
        return r < 0.04 ? 0 : r;
      };
      const cols = new Float64Array(img.width);
      let m = 0,
        sy = 0;
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const r = red(x, y);
          cols[x] += r;
          m += r;
          sy += r * y;
        }
      if (!m) return null;
      // (Where its red reaches a share `q` of all of it, from the left: a column partly)
      const at = (q: number) => {
        let sum = 0;
        for (let x = 0; x < img.width; x++) {
          if (sum + cols[x]! >= q * m) return x + (q * m - sum) / cols[x]!;
          sum += cols[x]!;
        }
        return img.width;
      };
      const y = sy / m + 0.5;
      return {
        first: { x: at(EDGE) / s + clip.x, y: y / s + clip.y },
        last: { x: at(1 - EDGE) / s + clip.x, y: y / s + clip.y },
      };
    },
    { data: shot.toString('base64'), clip, EDGE: 0.02 },
  );
  expect(out, 'the title in sight').not.toBeNull();
  return out!;
}
