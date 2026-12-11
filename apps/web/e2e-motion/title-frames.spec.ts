/**
 * Every frame of a card's ride out of its row and back, on a desktop screen that draws LCD
 * letters (ClearType-like: Windows, most Linux desktops) in the dark theme: the title must be
 * drawn as bright as at rest all the way, never dimmer, never heavier, never twice. The user saw
 * "some small flash, as if the text is not fully white throughout at the beginning and end of the
 * title animation" (card-title-flash): the title at rest drawn with LCD letters and the moving one
 * in grey-scale (a moving or fading layer never has them), and twins faded over the title where
 * both were half there, or a little apart.
 *
 * What the eye sees: the title painted pure red, the rest out of sight, every animation crawling
 * (the compositor draws it, card-title-raster) at each 60 Hz frame of the ride; its red's density
 * (amount over its width × height) against the title's at rest at either end, and between them
 * against where its size is. The rest is measured in grey-scale letters, as its copies draw it:
 * the user keeps LCD letters at rest, and the step to them the frame a copy takes over is accepted.
 */
import { expect, test, type Page } from './fixtures';
import { fileURLToPath } from 'node:url';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { closeScreens, screenAt } from './screen';
import { openStage } from './stage';

/** The scenario (TITLE_ID): a desktop's list by default; a phone's (path-phone-one) works too */
const ID = process.env.TITLE_ID ?? 'path-desktop-one';
const SCENARIO = ALL_SCENARIOS.find((s) => s.id === ID)!;
const PHONED = SCENARIO.viewport === 'phone';
const TYPES = {
  own: '',
  tracked: ':where(body, body *) { letter-spacing: -0.01em; }',
} as const;
const DPRS = process.env.TITLE_DPR?.split(',').map(Number) ?? (PHONED ? [2.625] : [1, 1.25, 1.5]);
/**
 * How far its density may be from at rest's, as a part (a scaled title is drawn from a raster at
 * the card's size: a few % lighter on its way), and where it's drawn as at rest (its amount within
 * `still` of one end's), how far its centre may be from there, px
 */
const NEAR = { density: 0.05, still: 0.002, at: 0.05 };
/**
 * How far its centre may be past where it lands on a frame, px (TITLE_PATH=0: not checked, only
 * logged with TITLE_LOG)
 */
const PATH = { cx: 0.05, cy: 0.05 };
/**
 * How far it may step back from one frame to the next where the scaled title is drawn, px (a
 * twin's frames: `PATH`): a scaled layer's raster is drawn on quantized places, up to a tenth of
 * a px back in the sheet's slow tail (0.08 at 1x), where the scaled title rides as long as its
 * size isn't its twin's yet (ride.ts `MATCH`, its way straight)
 */
const BACK = 0.12;

/** LCD letters, as a ClearType screen draws them (fontconfig's sub-pixel order, no hinting) */
const LCD = { FONTCONFIG_FILE: fileURLToPath(new URL('fonts/lcd.conf', import.meta.url)) };

test.afterEach(closeScreens);

for (const [type, css0] of Object.entries(TYPES))
  for (const dpr of DPRS)
    if (!process.env.TITLE_TYPES || process.env.TITLE_TYPES.split(',').includes(type))
      test(`title as bright as at rest on every frame: ${type} type, ${dpr}x`, async ({
        baseURL,
        launchOptions,
      }) => {
        const scenario = SCENARIO;
        const { page } = await screenAt(dpr, {
          phone: PHONED,
          baseURL,
          env: LCD,
          launch: launchOptions,
        });
        const css = css0 + (process.env.TITLE_CSS ?? '');
        if (css)
          await page.addInitScript((css) => {
            const add = () =>
              document.head.append(
                Object.assign(document.createElement('style'), { textContent: css }),
              );
            if (document.head) add();
            else document.addEventListener('DOMContentLoaded', add);
          }, css);
        const stage = await openStage(page, ID, {
          setup: true,
          theme: 'dark',
          ...(PHONED ? { init: touchOnlyPhone } : {}),
        });
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(dpr);
        await paint(page, scenario.task!.slice(0, 20));
        const band = await page.evaluate(
          (width) => {
            const r = document.querySelector('[data-ink]')!.getBoundingClientRect();
            return {
              x: Math.floor(r.left - 8),
              y: Math.floor(r.top - 14),
              width,
              height: 52,
            };
          },
          Number(process.env.TITLE_BAND) || 280,
        );
        const found: string[] = [];
        // The title at rest as the screen draws it, and in grey-scale letters (the row on a layer
        // of its own: what its copies draw; its LCD letters at rest are the user's choice, kept, a
        // step in brightness the frame a copy takes over, card-title-flash)
        const grey = async () => {
          const on = await page.addStyleTag({
            content: "[data-testid='task'] { will-change: opacity !important; }",
          });
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
          const i = await ink(page, band);
          await on.evaluate((n) => n.remove());
          return i;
        };
        const lcd = await ink(page, band);
        const row = await grey();
        // (A phone's density draws grey-scale letters only; TITLE_LCD=0 for a list that has none)
        if (!PHONED && process.env.TITLE_LCD !== '0')
          expect(lcd.lcd, `LCD letters (${lcd.lcd} against ${row.lcd})`).toBeGreaterThan(
            row.lcd + 3,
          );
        for (const action of ['open', PHONED ? 'close-back' : 'close-escape'] as const) {
          if (action !== 'open' && PHONED)
            await page.waitForFunction(() => window.motionStage!.entered(), null, {
              timeout: 10_000,
            });
          const gesture = await stage.gesture(action);
          expect(gesture, action).not.toBeNull();
          const from = action === 'open' ? row : await grey();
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
          const frames: { t: number; i: Ink; twin: boolean }[] = [];
          for (let t = 0; t < end + 1000 / 60; t += 1000 / 60) {
            const at = Math.min(t, end - 0.5);
            await page.evaluate((t) => {
              for (const a of document.getAnimations()) a.currentTime = t;
            }, at);
            await page.evaluate(
              () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
            );
            // (Whether a twin draws it: a twin moves by whole device px, never back)
            const twin = await page.evaluate(() =>
              [...document.querySelectorAll('[data-ride-title]')].some((e) => {
                // (Its carrier's opacity shows it or not)
                for (let n: Element | null = e; n; n = n.parentElement)
                  if (getComputedStyle(n).opacity !== '1') return false;
                return true;
              }),
            );
            frames.push({ t: at, i: await ink(page, band), twin });
          }
          await page.evaluate(() => {
            for (const a of document.getAnimations()) {
              a.playbackRate = 1;
              a.play();
            }
          });
          await stage.settled();
          await page.waitForTimeout(300);
          const to = await grey();
          // Between its ends, its density as its width has it between theirs
          const [a, b] = [from, to];
          // Its way: straight on towards where it lands, never back, never past it, on every frame,
          // where a twin and the scaled title swap too (the user saw it rise past its place opening
          // and settle down at the end: card-title-jump). Its letters' middle goes straight on
          // while it grows (ride.ts `eye`), both start and land on the device pixel row text at
          // rest stands on, and the card rests on whole device px. Logged with TITLE_LOG.
          for (const k of ['cx', 'cy'] as const) {
            const dir = Math.sign(b[k] - a[k]);
            if (process.env.TITLE_LOG) {
              let back = 0;
              let past = 0;
              for (const [n, { i }] of frames.entries()) {
                if (n) back = Math.max(back, (frames[n - 1]!.i[k] - i[k]) * dir);
                past = Math.max(past, (i[k] - b[k]) * dir);
              }
              console.log(
                `PATH ${type} ${dpr}x ${action} ${k} back ${back.toFixed(2)} past ${past.toFixed(2)}`,
              );
            }
            for (const [n, { t, i, twin }] of frames.entries()) {
              const back = n ? (frames[n - 1]!.i[k] - i[k]) * dir : 0;
              const most = twin && frames[n - 1]?.twin ? PATH[k] : BACK;
              const past = (i[k] - b[k]) * dir;
              if (
                process.env.TITLE_PATH !== '0' &&
                (back > most || past > PATH[k] || (!dir && Math.abs(i[k] - b[k]) > PATH[k]))
              )
                found.push(
                  `${action} at ${t.toFixed(0)} ms: ${k} ${i[k]} (from ${a[k]} to ${b[k]}${back > most ? `, back ${back.toFixed(2)}` : ''})`,
                );
            }
          }
          for (const [n, { t, i }] of frames.entries()) {
            const p = Math.min(1, Math.max(0, (i.width - a.width) / (b.width - a.width || 1)));
            const want = a.d + (b.d - a.d) * p;
            const off = i.d / want - 1;
            if (process.env.TITLE_LOG)
              console.log(
                `${type} ${dpr}x ${action} t=${t.toFixed(1)} d ${(off * 100).toFixed(2)}% m ${i.m} w ${i.width} cx ${i.cx} cy ${i.cy} lcd ${i.lcd}`,
              );
            if (Math.abs(off) > NEAR.density)
              found.push(`${action} at ${t.toFixed(0)} ms: density ${(off * 100).toFixed(1)} %`);
            // Its first and last frames, drawn as an end's title at rest: there, not a device pixel
            // off (between them, the twins drawn as at rest move with the title's line)
            for (const r of [a, b])
              if (
                (n === 0 || n === frames.length - 1) &&
                Math.abs(i.m / r.m - 1) < NEAR.still &&
                (Math.abs(i.cx - r.cx) > NEAR.at || Math.abs(i.cy - r.cy) > NEAR.at)
              )
                found.push(
                  `${action} at ${t.toFixed(0)} ms: at rest ${(i.cx - r.cx).toFixed(2)}, ${(i.cy - r.cy).toFixed(2)} px off`,
                );
          }
          if (process.env.TITLE_LOG)
            console.log(
              `${type} ${dpr}x ${action} from ${JSON.stringify(from)} to ${JSON.stringify(to)}`,
            );
        }
        expect(found, `${type} type, ${dpr}x: the title`).toEqual([]);
      });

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

interface Ink {
  m: number;
  cx: number;
  cy: number;
  sdy: number;
  width: number;
  /** Its red per CSS px² of its box: how bright it's drawn */
  d: number;
  /** Of its red pixels, the % with colour fringes: LCD letters have them */
  lcd: number;
}

async function ink(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip });
  const out = await page.evaluate(
    async ({ data, clip }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const s = img.width / clip.width;
      let n = 0,
        m = 0,
        sx = 0,
        sy = 0,
        syy = 0,
        fr = 0;
      const cols = new Float64Array(img.width);
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const k = (y * img.width + x) * 4;
          const r = Math.max(0, (px[k]! - Math.max(px[k + 1]!, px[k + 2]!)) / 255);
          if (r < 0.04) continue;
          // (Red letters: grey-scale ones are red over grey, LCD ones fringe green or blue)
          if (Math.abs(px[k + 1]! - px[k + 2]!) > 12) fr++;
          m += r;
          n++;
          sx += r * x;
          sy += r * y;
          syy += r * y * y;
          cols[x] += r;
        }
      if (!m) return null;
      const cy = sy / m;
      let left = 0;
      while (left < cols.length && cols[left]! <= 0.5) left++;
      let right = cols.length - 1;
      while (right > 0 && cols[right]! <= 0.5) right--;
      const width = (right + 1 - left) / s;
      const sdy = Math.sqrt(syy / m - cy * cy) / s;
      return {
        m: m / s / s,
        cx: sx / m / s + clip.x,
        cy: cy / s + clip.y,
        sdy,
        width,
        d: m / s / s / (width * sdy),
        lcd: (fr / n) * 100,
      };
    },
    { data: shot.toString('base64'), clip },
  );
  expect(out, 'the title in sight').not.toBeNull();
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return Object.fromEntries(Object.entries(out!).map(([k, v]) => [k, r(v)])) as unknown as Ink;
}
