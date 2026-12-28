/**
 * A task's title as its card opens and closes in place, and as a new task is added (azenI0jP,
 * L2LOsbUH; part of `pnpm motion:check`):
 *
 * - **over other text:** the title always glides, but while not overlapping. On
 *   every frame of an open, a close or an add, where the title moving between its row and its card
 *   (`[data-moving-title]`) is drawn over another text that can be seen (not under the card's
 *   opaque surface, not cut away, not transparent): lib/motion-lab/overlap-probe.ts, sampled
 *   right before each frame is painted. None may be.
 * - **blink:** when the title glides into its position in the list, it
 *   must not blink (temporarily vanish for a few frames). What the eye sees, not what the main
 *   thread says: the task's title is painted pure red wherever
 * it is (its row's, the card's field, the copy that travels between them: everything showing its
 * text), every frame the compositor sends (CDP screencast) is decoded, and its red pixels counted.
 * From the gesture until the motion is over, every frame must show at least `FLOOR` of what the
 * title shows at its ends (the card's, then its row's): a frame with less is one where it
 * vanished, the float's title gone before the row's is drawn, or the other way round.
 *
 *
 * Full Chromium (it draws as the user's browser does), the CPU slowed 4×. Results (the red counts
 * per frame, the frames around a dip, what the title was over) in motion-results/title-glide/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type CDPSession, type Page } from './fixtures';
import type { OverlapReport } from '../src/lib/motion-lab/overlap-probe';
import type { MotionAction } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { DESKTOP, openStage, PHONE, scenarioOf } from './stage';

const OUT = resolve('motion-results/title-glide');
const ONLY = process.env.MOTION_ONLY?.split(',');

/** Desktop and phone, a row in the middle and low on the screen, a board, Today, new tasks */
const PATHS = [
  'path-long-desktop',
  'path-long-desktop-low',
  'path-long-low',
  'path-phone-one',
  'board',
  'phone-board-open',
  'upcoming',
  'path-long-new',
  'new',
  'agents-new-desktop',
  'phone-new',
  'board-new',
  'desktop-upcoming-new',
  'phone-upcoming-new',
];
/** New tasks in a long list, its end out of sight from its top: played with the list at its end */
const TO_END = ['new', 'phone-new'];
/** What closes a card into its row, or adds a new task: the title lands in the list */
const LANDS: MotionAction[] = [
  'close-escape',
  'close-back',
  'close-outside',
  'close-save',
  'add-enter',
];
/** Of the title's red at its ends (the less of the two), what every frame must show */
const FLOOR = 0.4;

test.use({ channel: 'chromium' });

for (const id of PATHS) {
  const scenario = scenarioOf(id);
  if (ONLY && !ONLY.includes(id)) continue;
  test(`title glide ${id}`, async ({ browser }) => {
    test.setTimeout(4 * 60_000);
    const context = await browser.newContext(scenario.viewport === 'phone' ? PHONE : DESKTOP);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const phone = scenario.viewport === 'phone';
    const stage = await openStage(page, id, {
      rest: 0,
      setup: true,
      ...(phone ? { init: touchOnlyPhone } : {}),
    });
    // New tasks written in place: the list at its end, where they go. From its top that's out of
    // sight, and + writes the task in a card floating over the page, the list scrolled to its row
    // only once added (HsQVRTru): no title lands from the card into its row.
    if (TO_END.includes(id))
      await page.evaluate(() => {
        const list = document
          .querySelector('main [data-testid=section-tasks]')
          ?.closest<HTMLElement>('.overflow-y-auto');
        list?.scrollTo({ top: list.scrollHeight, behavior: 'instant' });
      });
    const cdp = await stage.cdp();
    const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const decoderContext = await browser.newContext({ viewport: { width: 400, height: 300 } });
    const decoder = await decoderContext.newPage();
    const dir = join(OUT, id);
    mkdirSync(dir, { recursive: true });
    const found: string[] = [];
    /** A new task's title, as its card holds it once written */
    let draft: string | null = null;
    for (const [i, action] of scenario.sequence.entries()) {
      // The title that lands: the new one's (Escape gives that up), or the task's whose card
      // is open, as the page shows it (not which one the steps should have opened: a switch whose
      // row is under the open card taps the card, and the step after it closed that card while
      // this measured the other row's title dimmed behind it, 99KQRRNk).
      let title: string | null = null;
      if (action === 'new') draft = null;
      else if (draft !== null && LANDS.includes(action)) {
        title = action === 'close-escape' ? null : draft;
        draft = null;
      } else if (LANDS.includes(action)) title = await openTitle(page);
      const gesture = await stage.gesture(action);
      const name = `${String(i + 1).padStart(2, '0')}-${action}`;
      if (!gesture) {
        found.push(`${name}: nothing to do it on`);
        continue;
      }
      await page.evaluate(() => window.motionStage!.overlaps.start());
      if (!LANDS.includes(action) || !title) {
        await perform(page, gesture, stage.phone);
        await settle(page, action);
        // Read from the card, not counted along `newTitles`: a new task given up with Escape comes
        // back in the next one ("Draft restored"), what's typed going after it. Counted, this
        // painted a title that never showed, and only the old rail's red Upcoming icon kept the
        // frames red (ufboJ7Fr).
        if (action === 'new') draft = await openTitle(page);
        over(found, name, await page.evaluate(() => window.motionStage!.overlaps.stop()), dir);
        continue;
      }
      await paint(page, title);
      const { frames, before } = await record(page, cdp, size, () =>
        perform(page, gesture, stage.phone),
      );
      const reds = await count(decoder, frames);
      if (process.env.BLINK_DUMP)
        frames
          .toSorted((a, b) => a.t - b.t)
          .forEach((f, k) =>
            writeFileSync(join(dir, `${name}-all-${k}.png`), Buffer.from(f.data, 'base64')),
          );
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(reds));
      // (Nothing drawn after the gesture, or no title at its end: the motion didn't run, or the
      // title's gone. However few frames a busy runner drew, 99KQRRNk: those it drew are judged.)
      if (reds.length <= before || !reds.at(-1)!.red)
        found.push(
          `${name}: ${reds.length - before} frames, ${reds.at(-1)?.red ?? 0} red px at the end`,
        );
      const dips = blinks(reds, before);
      for (const d of dips) {
        found.push(
          `${name}: frame ${d.i} of ${reds.length} (${d.t} ms): ${d.red} red px, the title's ends ${d.ends} (ms:red ${d.around})`,
        );
        const sorted = frames.toSorted((a, b) => a.t - b.t);
        for (const k of [d.i - 1, d.i, d.i + 1])
          if (sorted[k])
            writeFileSync(
              join(dir, `${name}-frame-${k}.png`),
              Buffer.from(sorted[k].data, 'base64'),
            );
      }
      over(found, name, await page.evaluate(() => window.motionStage!.overlaps.stop()), dir);
      await unpaint(page);
      await settle(page, action);
    }
    await decoderContext.close();
    await context.close();
    expect(found, `${id}: the title (motion-results/title-glide/${id})`).toEqual([]);
    expect(errors, 'errors on the page').toEqual([]);
  });
}

/** What the overlap probe saw: each other text the moving title was over, on how many frames */
function over(found: string[], name: string, report: OverlapReport | null, dir: string) {
  if (!report) return;
  writeFileSync(join(dir, `${name}-overlaps.json`), JSON.stringify(report));
  const frames = new Map<string, Set<number>>();
  for (const o of report.overlaps)
    frames.set(o.text, (frames.get(o.text) ?? new Set()).add(o.frame));
  for (const [text, f] of frames)
    found.push(`${name}: the title over “${text}” on ${f.size} of ${report.moving} frames`);
}

/** The start of the open card's title (in place, beside, the phone's sheet), or null */
function openTitle(page: Page) {
  return page.evaluate(() => {
    const field = document.querySelector<HTMLElement>(
      '[data-float-card] [data-detail-title], main [data-testid=inline-detail] [data-detail-title], [data-testid=task-sheet] [data-detail-title], [data-testid=new-task-card] [data-detail-title]',
    );
    if (!field) return null;
    const text = field instanceof HTMLTextAreaElement ? field.value : (field.textContent ?? '');
    return text.trim().slice(0, 30) || null;
  });
}

/**
 * Paints the title starting with `title` (a scenario names its task by its start) pure red wherever its text shows: its row's title, the card's field, the copy
 * flying between them. Marked as they come (a MutationObserver: before the frame is drawn).
 */
async function paint(page: Page, title: string) {
  await page.evaluate((title) => {
    const style = document.createElement('style');
    style.dataset.blinkStyle = '';
    style.textContent = `[data-blink-title], [data-blink-title] * {
      color: rgb(255 0 0) !important; -webkit-text-fill-color: rgb(255 0 0) !important;
      caret-color: transparent !important; text-decoration-color: rgb(255 0 0) !important;
    }
    /* Nothing else counted as the title: the phone bar's + is the brand's solid, red enough to
       pass for it (1000+ px once the bar is back as the card closes, ZA5LeGAf). */
    nav .pill-fab { filter: grayscale(1) !important; }`;
    document.head.append(style);
    const text = (el: Element) =>
      (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
        ? el.value
        : (el.textContent ?? '')
      ).trim();
    const mark = () => {
      for (const el of document.querySelectorAll(
        '[data-testid=task-title], [data-detail-title], [data-moving-title], [data-ride-title], body > div[style*="position: fixed"]',
      )) {
        // (A copy flying is text alone; the card, portalled there too, holds everything else.)
        if (el.parentElement === document.body && el.children.length) continue;
        // Its own text only: another row starting with it (the 'new' scenario's "SaffronSaffron",
        // a draft given up and written on) is another task, and counted it moved the floor with
        // whatever was on screen at the end (ZA5LeGAf). (`title` is cut at 30 characters.)
        const t = text(el);
        if (t === title || (title.length >= 30 && t.startsWith(title)))
          (el as HTMLElement).dataset.blinkTitle = '';
      }
    };
    mark();
    const mo = new MutationObserver(mark);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    (window as { blinkStop?: () => void }).blinkStop = () => mo.disconnect();
  }, title);
}

async function unpaint(page: Page) {
  await page.evaluate(() => {
    (window as { blinkStop?: () => void }).blinkStop?.();
    document.querySelector('[data-blink-style]')?.remove();
    for (const el of document.querySelectorAll<HTMLElement>('[data-blink-title]'))
      delete el.dataset.blinkTitle;
  });
}

interface Frame {
  t: number;
  data: string;
}

/** Every frame the compositor sends from just before `act` until the motion is over */
async function record(
  page: Page,
  cdp: CDPSession,
  size: { w: number; h: number },
  act: () => Promise<void>,
) {
  const frames: Frame[] = [];
  const onFrame = (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on('Page.screencastFrame', onFrame);
  await cdp.send('Page.startScreencast', {
    format: 'png',
    everyNthFrame: 1,
    maxWidth: size.w,
    maxHeight: size.h,
  });
  await page.waitForTimeout(150);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // (The frames from before the gesture: the title as it was.)
  const before = frames.length;
  await act();
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.motionStage!.settled());
  await page.waitForTimeout(150);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.send('Page.stopScreencast');
  cdp.off('Page.screencastFrame', onFrame);
  return { frames, before };
}

/** Each frame's red pixels (the title's), with its time from the first, in the order drawn */
async function count(decoder: Page, frames: Frame[]) {
  const t0 = Math.min(...frames.map((f) => f.t));
  const out: { t: number; red: number }[] = [];
  for (const f of frames.toSorted((a, b) => a.t - b.t)) {
    const red = await decoder.evaluate(async (data) => {
      const img = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
      );
      const canvas = new OffscreenCanvas(img.width, img.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      let n = 0;
      // (Red: its letters' cores, wherever they are; their soft edges count less. Green and blue
      // under 90: the card's coral Save (211 104 93) and the coloured fringes of subpixel-smoothed
      // black text, which the gate's Chromium draws on every row once the motion is over (green
      // or blue 90-109), passed for it under 110, ~1000 px each: the ends doubled and the title
      // itself, mid-flight, read as a blink (Y7AuWjm6).)
      for (let k = 0; k < px.length; k += 4)
        if (px[k]! > 170 && px[k + 1]! < 90 && px[k + 2]! < 90) n++;
      return n;
    }, f.data);
    out.push({ t: Math.round(f.t - t0), red });
  }
  return out;
}

/**
 * Frames where the title shows less than FLOOR of what it shows at its ends: as it was before the
 * gesture (the card's: the last of the `before` frames, the screencast's first ones can be from
 * before it was painted red) and at the end (its row's). Between, it's one or the other, or the
 * card carrying it; never (nearly) none.
 */
export function blinks(reds: { t: number; red: number }[], before: number) {
  if (reds.length < 3) return [];
  const start = reds[Math.max(0, before - 1)]!.red;
  const end = reds.at(-1)!.red;
  const floor = Math.min(start, end) * FLOOR;
  const out: { i: number; t: number; red: number; ends: string; around: string }[] = [];
  for (let i = Math.max(1, before); i < reds.length - 1; i++)
    if (reds[i]!.red < floor)
      out.push({
        i,
        t: reds[i]!.t,
        red: reds[i]!.red,
        ends: `${start} → ${end}`,
        around: reds
          .slice(Math.max(0, i - 3), i + 4)
          .map((x) => `${x.t}:${x.red}`)
          .join(' '),
      });
  return out;
}

/** Waits until what the action started is over, as motion.spec.ts's next action would */
async function settle(page: Page, action: MotionAction) {
  await page.evaluate(() => window.motionStage!.settled());
  if (action === 'new' || action === 'open') await page.waitForTimeout(200);
}
