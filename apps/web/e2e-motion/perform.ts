/** Does a stage gesture (src/lib/motion-lab/stage.ts) with real input: mouse, touch, keys, Back. */
import type { CDPSession, Page } from '@playwright/test';
import { VIEWPORTS, type MotionAction } from '../src/lib/motion-lab/scenarios';
import type { Gesture } from '../src/lib/motion-lab/stage';

/**
 * Returns the second parts of `then` gestures that couldn't be done when their turn came (Back
 * with no entry to close): the gesture then did only half of what it's for (fl41i2A0).
 */
/** The point is outside the page's viewport (unknown on an Android device: never) */
function offScreen(page: Page, at: { x: number; y: number }) {
  const v = page.viewportSize();
  return !!v && (at.x < 0 || at.y < 0 || at.x >= v.width || at.y >= v.height);
}

export async function perform(page: Page, g: Gesture, phone: boolean): Promise<MotionAction[]> {
  if (g.type === 'then') {
    const missed = await perform(page, g.first, phone);
    await page.waitForTimeout(g.after);
    // A slow phone writes the card's entry later than `after`: Back before it closed nothing or
    // left the stage (fl41i2A0).
    if (g.until === 'entry')
      await page.waitForFunction(() => window.motionStage!.entered(), null, { timeout: 10_000 });
    // A tap before the Back that closed the card landed wrote the card it opened over the list's
    // entry: the next Back left the stage (ueVeDLVy).
    if (g.until === 'left')
      await page.waitForFunction(() => window.motionStage!.left(), null, { timeout: 10_000 });
    // Not one frame into a ride that began late (the editor loading on a busy runner): the card
    // moved for that frame and stood still as the next gesture took over, a jump to the probe
    // (switch-down-list, path-desktop-two; C67XP2KI). Its first fifth gone, it's mid-motion.
    await page.waitForFunction(() => !window.motionStage!.rideJustBegun(), null, {
      timeout: 10_000,
      polling: 'raf',
    });
    const next = await page.evaluate((a) => {
      window.motionStage!.probe.input();
      return window.motionStage!.gesture(a);
    }, g.next);
    return next
      ? [...missed, ...(await perform(page, next as Gesture, phone))]
      : [...missed, g.next];
  }
  if (g.type === 'call') await page.evaluate((a) => window.motionStage!.act(a), g.action);
  else if (g.type === 'key') await page.keyboard.press(g.key);
  else if (g.type === 'back') await page.goBack({ waitUntil: 'commit' }).catch(() => {});
  else if (g.type === 'keyboard') {
    // (An Android device's real keyboard resizes its page by itself.)
    if (!process.env.MOTION_ANDROID)
      await page.setViewportSize({
        width: VIEWPORTS.phone.width,
        height: g.top ?? VIEWPORTS.phone.height,
      });
  } else if (g.type === 'drag') {
    // A phone drags by touch (CDP: Playwright's touchscreen can only tap), a desktop by mouse.
    // (A mouse on a phone switched <html data-pointer> to mouse mid-drag: the card's lines took
    // their mouse sizes and its scrollers 10 px gutters in one frame, 2glhgme7.)
    const input = phone ? await touch(page) : mouse(page);
    const [first, ...rest] = g.points;
    let last = { x: first!.x, y: first!.y };
    await input.down(last);
    if (first!.wait) await page.waitForTimeout(first!.wait);
    for (const p of rest) {
      // (`at`: where that is now, e.g. an option of Quick edit, open only by now.)
      const to = p.at
        ? await page.evaluate(
            ([at, x, y]) => {
              const r = document.querySelector(at)?.getBoundingClientRect();
              return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x, y };
            },
            [p.at, p.x, p.y] as const,
          )
        : p;
      const steps = p.at ? 12 : 3;
      for (let i = 1; i <= steps; i++)
        await input.move({
          x: last.x + ((to.x - last.x) * i) / steps,
          y: last.y + ((to.y - last.y) * i) / steps,
        });
      last = { x: to.x, y: to.y };
      if (p.wait) await page.waitForTimeout(p.wait);
    }
    // Letting go is input too: what moved with the finger may turn back from there (a card
    // swiped short of closing springs back open).
    await page.evaluate(() => window.motionStage?.probe.input());
    await input.up();
  } else if (offScreen(page, g)) {
    // (A tap there does nothing: the scenario's open/close steps recorded nothing, GW6ANDQl.)
    throw new Error(`a tap at ${Math.round(g.x)}, ${Math.round(g.y)} is off the screen`);
  } else if (phone) {
    // + for a new task (the stage's `new`: the only tap with a text) where it is once it's the
    // one there to tap (below).
    const at = g.type === 'tap' && g.text ? await fabAt(page) : g;
    await tap(page, at);
  } else await page.mouse.click(g.x, g.y);
  if ((g.type === 'tap' || g.type === 'key') && g.text) await writeNew(page, g.text);
  return [];
}

/**
 * The middle of the phone's + (fab-add), once a finger there would land on it, not on what's
 * still over it or a row it's moving away from (else: what's there, in the error).
 */
export async function fabAt(page: Page) {
  const at = await page
    .waitForFunction(
      () => {
        const r = document.querySelector('[data-testid=fab-add]')?.getBoundingClientRect();
        if (!r?.width) return null;
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        return document.elementFromPoint(x, y)?.closest('[data-testid=fab-add]') ? { x, y } : null;
      },
      null,
      { polling: 'raf', timeout: 5_000 },
    )
    .then((h) => h.jsonValue())
    .catch(() => null);
  if (at) return at;
  const there = await page.evaluate(() => {
    const r = document.querySelector('[data-testid=fab-add]')?.getBoundingClientRect();
    if (!r) return 'no +';
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return `+ at ${Math.round(r.left)}, ${Math.round(r.top)} under ${el?.tagName} ${el?.getAttribute('data-testid') ?? el?.className}`;
  });
  throw new Error(`no + to tap for 5 s: ${there}`);
}

/**
 * `text` written in the new task's card that just opened. Once its title has the focus: the card
 * is built hidden until it's placed, and a hidden field takes none, so a focus() then did nothing,
 * the text went nowhere and the card stayed empty: its Enter added nothing, and the rest of
 * phone-new-floating-keyboard played on the wrong screen (the bar shown as the keyboard left,
 * a "jump" of 344 px; KDpJFjf2, on a slow first start).
 */
export async function writeNew(page: Page, text: string) {
  const field = '[data-testid=new-task-card] [data-detail-title]';
  // The app focuses it itself (its caret, and the Android app's keyboard, with it); only if it
  // hasn't in 2 s, here, each frame until it takes it.
  const focused = (force: boolean) =>
    page.waitForFunction(
      ([sel, force]) => {
        const f = document.querySelector<HTMLElement>(sel);
        if (force) f?.focus({ preventScroll: true });
        return !!f && document.activeElement === f;
      },
      [field, force] as const,
      { polling: 'raf', timeout: force ? 10_000 : 2_000 },
    );
  await focused(false)
    .catch(() => focused(true))
    // What the page had then: no card (the tap went nowhere), or one whose title won't take it.
    .catch(async (e: Error) => {
      const seen = await page
        .evaluate((sel) => {
          const card = document.querySelector<HTMLElement>('[data-testid=new-task-card]');
          const f = document.querySelector<HTMLElement>(sel);
          const a = document.activeElement;
          // (It has it by now: the page stood still as the wait ended, below.)
          if (f && a === f) return null;
          return JSON.stringify({
            cards: document.querySelectorAll('[data-testid=new-task-card]').length,
            floating: card?.hasAttribute('data-floating') ?? null,
            field: f ? { shown: f.checkVisibility(), inert: !!f.closest('[inert]') } : null,
            focus: a
              ? `${a.tagName} ${a.getAttribute('data-testid') ?? a.className}`.slice(0, 80)
              : null,
          });
        }, field)
        .catch((x: Error) => x.message);
      // A busy runner's emulator drew no frame for seconds, so the wait ran out with the card
      // there and its title focused, never asked again: the page's answer counts, not the clock's
      // (every failure of it on CI ended with the focus on the title, 5Pc6Ajlu).
      if (seen === null) {
        console.log("perform: the new card's title had the focus only as the wait for it ended");
        return;
      }
      throw new Error(`the new card's title didn't take the focus: ${seen}\n${e.message}`);
    });
  // In one go: typed key by key while its card opens, a long title's every new line pushed
  // what's below by a line at once (text wrapping, not the motion: path-long-new).
  await page.keyboard.insertText(text);
  const written = await page
    .locator(field)
    .evaluate((el) => (el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? '')));
  if (!written.includes(text))
    throw new Error(`the new card's title has "${written}", not "${text}"`);
}

interface Point {
  x: number;
  y: number;
}

function mouse(page: Page) {
  return {
    down: async (p: Point) => {
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
    },
    move: (p: Point) => page.mouse.move(p.x, p.y),
    up: () => page.mouse.up(),
  };
}

const sessions = new WeakMap<Page, CDPSession>();

async function session(page: Page) {
  let cdp = sessions.get(page);
  if (!cdp) {
    cdp = await page.context().newCDPSession(page);
    sessions.set(page, cdp);
  }
  return cdp;
}

/** The page's clock less this machine's, in ms (an emulator has its own) */
const clocks = new WeakMap<Page, number>();

/** How long a tap's finger is down, in ms: well short of a hold (250 ms, src/lib/dnd.ts) */
const TAP_MS = 50;

/**
 * A finger's quick tap. Its touch and lift carry their times: `touchscreen.tap` leaves them to
 * when the browser gets each, up to 124 ms apart on a loaded emulator, and from 250 ms on the app
 * rightly takes it for a hold, which opens nothing (phone-card-bar's step 3, 5Pc6Ajlu).
 * `late`: the lift is sent that much later, as on a machine that stalls between the two.
 * `to`: the finger goes there before it lifts, so it's no tap.
 */
export async function tap(page: Page, at: Point, late = 0, to?: Point) {
  const cdp = await session(page);
  let clock = clocks.get(page);
  if (clock === undefined) {
    // (Read before it gets here, so a touch is never made in the page's future.)
    clock = (await page.evaluate(() => performance.timeOrigin + performance.now())) - Date.now();
    clocks.set(page, clock);
  }
  const made = Date.now() + clock;
  const down = cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: at.x, y: at.y }],
    timestamp: made / 1000,
  });
  if (late) await new Promise((r) => setTimeout(r, late));
  await Promise.all([
    down,
    ...(to
      ? [
          cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: to.x, y: to.y }],
            timestamp: (made + TAP_MS / 2) / 1000,
          }),
        ]
      : []),
    cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
      timestamp: (made + TAP_MS) / 1000,
    }),
  ]);
}

/** One finger, by CDP's touch events (the context needs `hasTouch`) */
async function touch(page: Page) {
  const cdp = await session(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  return {
    down: (p: Point) => send('touchStart', p),
    move: (p: Point) => send('touchMove', p),
    up: () => send('touchEnd'),
  };
}

/**
 * For a phone's page (`addInitScript`): it stays touch only (`<html data-pointer>`, lib/pointer.ts).
 * Chromium's headless shell sends a mouse pointermove to 0, 0 as the page loads, which switched
 * it to mouse for good: every phone scenario ran with a mouse's sizes and grips (2glhgme7). Phones
 * here only touch (taps and drags above), so no mouse event gets to the app's listener.
 */
export function touchOnlyPhone() {
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'mouse') e.stopImmediatePropagation();
    },
    true,
  );
}
