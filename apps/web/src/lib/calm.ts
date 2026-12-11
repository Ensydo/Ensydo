import { motionBusyFor } from './motion-label';
import { HOLD_MAX_MS, afterPlays } from './motion/runtime/play';

export { HOLD_MAX_MS };

/**
 * Work that can wait doesn't run while something animates (html[data-calm=on], the lab
 * /dev/calm; off: as before). The app's animations are drawn on the main thread, a few ms a frame,
 * so anything else running in those 200–400 ms costs frames: reading the database after a sync, the
 * editor arriving, the card's editor being built. With calm on, such work waits for the motion.
 */
export const calm = () =>
  typeof document !== 'undefined' && document.documentElement.dataset.calm === 'on';

/**
 * A task's details are built once, unseen, as the app starts (WarmCard.svelte), so its first
 * opening is as quick as the next ones: with calm on, unless html[data-warm=off] (/dev/calm's
 * switch).
 */
export const warmCards = () => calm() && document.documentElement.dataset.warm !== 'off';

let warmedNow: () => void = () => {};
/** Resolves once WarmCard has built a task's details and taken them away again (/dev/calm waits) */
export const warmed = new Promise<void>((resolve) => (warmedNow = resolve));
/** WarmCard is done (or had nothing to do) */
export const markWarmed = () => warmedNow();

/** Longer than this isn't motion (an Undo countdown, a progress bar): not waited for */
const LONGEST_MOTION_MS = 2000;

/**
 * Motion under something that covers it (`[data-unseen-motion]` inside html[data-sheets]: the
 * phone bar fading out under a sheet that has slid in over it). Nobody sees it, so nothing waits
 * for it: the sheet's editor, built after the sheet's motion, came 120 ms later, and a swipe begun
 * on its stand-in lost its touch when the editor replaced it.
 */
function unseen(target: Element | null | undefined) {
  if (!document.documentElement.hasAttribute('data-sheets')) return false;
  return !!target?.closest('[data-unseen-motion]');
}

/**
 * The animations running now, as they start (`watchMotion`), so asking how long they take asks
 * the browser nothing. `document.getAnimations()` (with each one's computed timing) updated the
 * page's style wherever it was called: on desktops ~10 s of long frames a day, 61 ms on average,
 * mostly forced style and layout (vfiGcwN6).
 * - Web Animations (the motion runtime, Svelte's transitions, the rest of `.animate()`), by their
 *   end as planned: a finite one of at most LONGEST_MOTION_MS, until it finishes or is cancelled.
 * - CSS transitions and animations (sheets, menus, the sidebar), by their events: from
 *   `transitionrun`/`animationstart` to their end or cancel; one that repeats (a pulse), runs
 *   LONGEST_MOTION_MS, leaves the page or is a countdown (`[data-not-motion]`) isn't motion.
 */
const scripted = new Map<Animation, number>();
/** Per element, per `t <property>`/`a <name>`: runs not ended yet, and when the first began */
const css = new Map<Element, Map<string, { runs: number; began: number }>>();
/** How often a CSS one is looked at again while it runs: its end isn't known ahead (ms) */
const CSS_RECHECK_MS = 50;
/**
 * CSS animations that repeat (spinners, skeletons, a pulse): only their first `animationiteration`
 * would say so, a whole cycle on; the sync icon's spin ran during every sync, which is when
 * changes from elsewhere come in.
 */
const ENDLESS = /^(spin|pulse|ping|bounce|boot-pulse|bs-spin-|voice-idle|.*move-progress)/;
let watching = false;

function scriptEnd(a: Animation): number | null {
  const t = (a.effect?.getTiming() ?? {}) as EffectTiming;
  const duration = typeof t.duration === 'number' ? t.duration : 0;
  const end = (t.delay ?? 0) + duration * (t.iterations ?? 1) + (t.endDelay ?? 0);
  return Number.isFinite(end) && end > 0 && end <= LONGEST_MOTION_MS ? end : null;
}

/**
 * Starts following the page's animations (once, before the app's first work: hooks.client.ts).
 * Until it runs, `animationsBusyFor` knows only the named transitions.
 */
export function watchMotion() {
  if (watching || typeof Element === 'undefined' || typeof document === 'undefined') return;
  watching = true;
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
    const a = animate.apply(this, args);
    const end = calm() ? scriptEnd(a) : null;
    if (end !== null) {
      scripted.set(a, end);
      const drop = () => scripted.delete(a);
      a.addEventListener('finish', drop);
      a.addEventListener('cancel', drop);
      a.addEventListener('remove', drop);
    }
    return a;
  };
  const key = (e: Event) =>
    'propertyName' in e
      ? `t ${(e as TransitionEvent).propertyName}`
      : `a ${(e as AnimationEvent).animationName}`;
  const run = (e: Event) => {
    // (A countdown, `[data-not-motion]`, runs seconds: its length isn't in the event.)
    // (Nothing waits for motion with calm off: nothing would ever look these up and let go.)
    if (!calm() || !(e.target instanceof Element) || e.target.hasAttribute('data-not-motion'))
      return;
    if ('animationName' in e && ENDLESS.test((e as AnimationEvent).animationName)) return;
    let byKey = css.get(e.target);
    if (!byKey) css.set(e.target, (byKey = new Map()));
    const k = key(e);
    const was = byKey.get(k);
    if (was) was.runs++;
    else byKey.set(k, { runs: 1, began: performance.now() });
  };
  // (A retargeted transition sends a cancel and a run in one frame, in either order: counted.)
  const end = (e: Event) => {
    const byKey = e.target instanceof Element ? css.get(e.target) : undefined;
    const k = key(e);
    const was = byKey?.get(k);
    if (!was || --was.runs > 0) return;
    byKey!.delete(k);
    if (!byKey!.size) css.delete(e.target as Element);
  };
  const endless = (e: Event) => {
    const byKey = e.target instanceof Element ? css.get(e.target) : undefined;
    byKey?.delete(key(e));
  };
  const on = (type: string, fn: (e: Event) => void) => document.addEventListener(type, fn, true);
  on('transitionrun', run);
  on('animationstart', run);
  on('transitionend', end);
  on('transitioncancel', end);
  on('animationend', end);
  on('animationcancel', end);
  on('animationiteration', endless);
}

/**
 * How long the animations running now still take (ms): the app's named transitions
 * (`motionBusyFor`), and every other finite one: Web Animations (FLIP, the drop landing) and CSS
 * ones (sheets, menus, the sidebar), which never told `motionBusyFor` (`watchMotion`). Endless
 * ones (a pulse) don't count. Cheap: it asks the browser nothing that updates the page's style.
 */
export function animationsBusyFor(): number {
  let left = motionBusyFor();
  for (const [a, end] of scripted) {
    // (A Web Animation's own state is script's: reading it updates no style.)
    if (a.playState === 'finished' || a.playState === 'idle') {
      scripted.delete(a);
      continue;
    }
    if (a.playState === 'paused') continue;
    if (unseen((a.effect as KeyframeEffect | null)?.target)) continue;
    const now = typeof a.currentTime === 'number' ? a.currentTime : 0;
    left = Math.max(left, (end - now) / (Math.abs(a.playbackRate) || 1));
  }
  const now = performance.now();
  for (const [el, byKey] of css) {
    if (!el.isConnected) {
      css.delete(el);
      continue;
    }
    if (unseen(el)) continue;
    for (const [k, t] of byKey) {
      const ranFor = now - t.began;
      if (ranFor >= LONGEST_MOTION_MS) byKey.delete(k);
      else left = Math.max(left, Math.min(CSS_RECHECK_MS, LONGEST_MOTION_MS - ranFor));
    }
    if (!byKey.size) css.delete(el);
  }
  return left;
}

/**
 * Resolves once nothing moves, or after `max` ms at the latest (work must still happen when
 * something keeps animating). Right away when calm is off.
 */
export function afterMotion(max = 800): Promise<void> {
  if (!calm()) return Promise.resolve();
  const began = performance.now();
  return new Promise((resolve) => {
    const check = () => {
      const waited = performance.now() - began;
      const busy = waited < max ? animationsBusyFor() : 0;
      if (!busy) return resolve();
      setTimeout(check, Math.min(busy + 16, max - waited));
    };
    // (Not at once: asking for the animations in the middle of a tap's work restyled the page
    // there, ~17 ms of a phone's frame; a moment later it's drawn and costs little.)
    setTimeout(check);
  });
}

/**
 * At the latest, `afterFirstFrame` runs its work this long after it was asked (ms): a page that
 * draws no frame (a hidden tab) still saves
 */
const FIRST_FRAME_MAX_MS = 500;

/**
 * Resolves (and runs `fn`) once the next frame has been drawn: the frame's callbacks, then a task
 * after them. A tap's handler starts only what the user sees change and hands the rest here: URL
 * and history, saving, telemetry, lookups (rule 1, docs/development.md#a-tap-does-only-its-first-frame).
 * `scheduler.yield()` alone wouldn't do: it can run before the frame.
 */
export function afterFirstFrame(fn?: () => void): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      clearTimeout(latest);
      waiting.delete(run);
      try {
        fn?.();
      } finally {
        resolve();
      }
    };
    const latest = setTimeout(run, FIRST_FRAME_MAX_MS);
    requestAnimationFrame(() => setTimeout(run));
    waiting.add(run);
    watchHiding();
  });
}

/** `afterFirstFrame`'s work not run yet: run at once when the page hides (a save mustn't be lost) */
const waiting = new Set<() => void>();
let hidingWatched = false;
/**
 * A page that hides (the app sent to the background, a tab switched away, closed) draws no frame,
 * and its timers may not run before it's frozen: what waits for a frame runs then.
 */
function watchHiding() {
  if (hidingWatched || typeof addEventListener !== 'function') return;
  hidingWatched = true;
  const flush = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
    for (const run of [...waiting]) run();
  };
  addEventListener('visibilitychange', flush);
  addEventListener('pagehide', () => {
    for (const run of [...waiting]) run();
  });
}

/**
 * `afterFirstFrame`, and with calm on, after the motion the tap started too (`afterMotion`): for
 * a tap's work that would cost the motion's frames (rule 1).
 */
export async function afterTap(fn?: () => void): Promise<void> {
  await afterFirstFrame();
  await afterMotion();
  fn?.();
}

/** Runs `fn` when the browser is idle (and nothing moves, with calm on) */
export function whenIdle(fn: () => void, timeout = 3000) {
  const idle = (cb: () => void) =>
    typeof requestIdleCallback === 'function'
      ? requestIdleCallback(cb, { timeout })
      : setTimeout(cb, 200);
  idle(() => void afterMotion().then(fn));
}

/**
 * Holds work that can wait (showing what a sync brought, merging what it pulled) while one of the
 * app's motions plays: the runtime's plays (motion/runtime/play.ts) and its named transitions
 * (`motionBusyFor`), at most `max` ms in all, and no longer once `signal` aborts (the user wants
 * it now). Cheap to ask, unlike `animationsBusyFor`: it asks the browser nothing (FexwPUA7: on
 * a phone, a read's apply landing mid-motion took 200–390 ms frames). Right away with
 * calm off.
 */
export async function holdForMotion(signal?: AbortSignal, max = HOLD_MAX_MS): Promise<void> {
  if (!calm()) return;
  const began = performance.now();
  await afterPlays(max, signal);
  const left = Math.min(motionBusyFor(), max - (performance.now() - began));
  if (left <= 0 || signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, left);
    signal?.addEventListener('abort', done, { once: true });
  });
}
