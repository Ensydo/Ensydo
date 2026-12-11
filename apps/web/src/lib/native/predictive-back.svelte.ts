/**
 * Android's predictive Back (hYNd0mag), behind the `predictive-back` developer flag: the native
 * side is PredictiveBackPlugin.kt (Android 14 and later). Off, the app keeps @capacitor/app's
 * `backButton` (index.ts).
 *
 * - Back is only taken while it closes something (`sync`: an open layer, or a history entry to go
 *   back to); with nothing, Android shows its own back-to-home peek.
 * - The gesture peeks what Back closes (the open card, a sheet, a dialog; not a menu, which Back
 *   doesn't close): it follows the finger (smaller, shifted away from the edge it started at) and
 *   springs back on cancel; on commit it grows back to its size as its own close runs (the card
 *   shrinks into its row). Only `scale` and `translate`, which add to a layer's own `transform`
 *   motion. No peek with reduced motion.
 * - With nothing open, Back to the list before is peeked natively, from a snapshot of that list
 *   (`snapshot`), taken while it's shown and still: nothing per frame crosses the bridge then.
 *   The phone's bar (the pill and +) isn't part of the list: it stays where it is (user, 2026-12-05).
 *   Each snapshot carries pictures of its parts (`pins`); while the list peeks they're laid over
 *   the moving WebView where the bar is, and the page's own bar is hidden.
 */
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { navigating, page } from '$app/state';
import { backAtStart, goBack, landed, openLayers, watchLayers } from '../back.svelte';
import { afterPaint } from '../gradually.svelte.js';
import { reducedMotion } from '../motion/tokens.js';

type Edge = 'left' | 'right' | 'none';

interface PredictiveBack {
  use(o: { on: boolean }): Promise<{ on: boolean }>;
  sync(o: { layers: boolean; entry: number | null }): Promise<void>;
  snapshot(o: { entry: number; pins: Pin[] }): Promise<{ taken: boolean }>;
  painted(): Promise<void>;
  forget(): Promise<void>;
  addListener(
    e: 'backStarted',
    cb: (e: { edge: Edge; list: boolean }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    e: 'backProgress',
    cb: (e: { progress: number; edge: Edge }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(e: 'backCancelled', cb: () => void): Promise<PluginListenerHandle>;
  addListener(e: 'listSettled', cb: () => void): Promise<PluginListenerHandle>;
  addListener(
    e: 'backInvoked',
    cb: (e: { canGoBack: boolean; list: boolean }) => void,
  ): Promise<PluginListenerHandle>;
}

/** The history entry shown (SvelteKit's index, one more per entry pushed) */
function entryNow(): number | null {
  const meta = (history.state as Record<string, { historyIndex?: number }> | null)?.[
    'sveltekit:metadata'
  ];
  return typeof meta?.historyIndex === 'number' ? meta.historyIndex : null;
}

/** Something Back closes is open on top of the list: a layer, the task's card */
const somethingOpen = () => openLayers() > 0 || !!page.state.layers?.length || !!page.state.sheet;

/** @capacitor/app, as much as this needs of it */
interface CapApp {
  toggleBackButtonHandler(o: { enabled: boolean }): Promise<void>;
  minimizeApp(): Promise<void>;
}

/** In sessionStorage while @capacitor/app's handler is off: a reload without the flag turns it on */
export const HANDLER_OFF = 'ensydo:predictive-back-handler-off';

/**
 * The element Back closes now, peeked by the gesture: the newest open dialog or sheet
 * (portalled in the order they open), else the task's card.
 */
function peekTarget(): HTMLElement | null {
  const open = [
    ...document.querySelectorAll<HTMLElement>(
      ':is([role=dialog], [role=alertdialog]):not([data-state=closed])',
    ),
  ].filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  const top = open.at(-1);
  if (top) return top;
  // The phone's card is a region in the list (TaskDetail's inline card), not a dialog
  return (
    [...document.querySelectorAll<HTMLElement>('[data-testid=inline-detail]')].find((el) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    ) ?? null
  );
}

/** Material's predictive back for a surface: smaller, and shifted away from the edge */
export function peekStyle(progress: number, edge: Edge, width: number) {
  const p = Math.min(1, Math.max(0, progress));
  // A decelerating curve, near the native peek's (Material's PathInterpolator(0.1, 0.1, 0, 1))
  const eased = 1 - (1 - p) ** 3;
  const scale = 1 - 0.1 * eased;
  const shift = Math.max(0, width / 20 - 8) * eased * (edge === 'right' ? -1 : 1);
  return {
    scale: String(Math.round(scale * 1000) / 1000),
    translate: `${Math.round(shift)}px 0px`,
  };
}

/** Frame times while a gesture runs, for the emulator's measurements (test/predictive-back.ts) */
interface Frames {
  list: number[];
  events: number;
}
declare global {
  var __predictiveBack: Frames[] | undefined;
}

/** A part of the page that stays put while the list peeks: its box and corner radius, CSS px */
interface Pin {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

/** The phone's bar (MobileNav): what stays put while the list peeks, hidden meanwhile */
const bar = () => document.querySelector<HTMLElement>('[data-fabs]');

/** The bar's surfaces as drawn now: the pill and + (each round-ended), visible ones only */
function barPins(root: ParentNode = document): Pin[] {
  return [
    ...root.querySelectorAll<HTMLElement>('[data-testid=nav-bar], [data-testid=fab-add]'),
  ].flatMap((el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) return [];
    return [{ x: b.x, y: b.y, w: b.width, h: b.height, r: Math.min(b.width, b.height) / 2 }];
  });
}

/** How long a list stays still before its snapshot is taken */
const STILL_MS = 500;

/** Gestures kept in `__predictiveBack` */
const KEEP = 20;

/**
 * Takes Back over from @capacitor/app's handler. False when it can't (an older APK, Android before
 * 14): the caller keeps the old handler.
 */
export async function startPredictiveBack(app: CapApp): Promise<boolean> {
  const Back = registerPlugin<PredictiveBack>('PredictiveBack');
  const used = await Back.use({ on: true }).catch(() => null);
  if (!used?.on) return false;
  try {
    await app.toggleBackButtonHandler({ enabled: false });
    sessionStorage.setItem(HANDLER_OFF, '1');
    await listen(Back, app);
    return true;
  } catch {
    // Back as before, whatever got set up
    await Back.use({ on: false }).catch(() => {});
    await app.toggleBackButtonHandler({ enabled: true }).catch(() => {});
    sessionStorage.removeItem(HANDLER_OFF);
    return false;
  }
}

async function listen(Back: PredictiveBack, app: CapApp) {
  // What Back would do: told after every change of the history or the open layers.
  let syncing = false;
  const sync = () => {
    if (syncing) return;
    syncing = true;
    setTimeout(() => {
      syncing = false;
      void Back.sync({ layers: somethingOpen(), entry: entryNow() });
      still();
    });
  };
  watchLayers(sync);
  $effect.root(() => {
    $effect(() => {
      void page.url.href;
      void page.state;
      sync();
    });
  });

  // The list's snapshot, once it has stood still a while with nothing open on it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gesture = false;
  const still = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const entry = entryNow();
      if (gesture || entry === null || somethingOpen() || document.hidden) return;
      void Back.snapshot({ entry, pins: barPins() });
    }, STILL_MS);
  };
  addEventListener('scroll', still, { capture: true, passive: true });
  new MutationObserver(still).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  // The layer the gesture peeks
  let target: HTMLElement | null = null;
  let before = { scale: '', translate: '', origin: '' };
  let frames: Frames | null = null;
  let frameLoop = 0;
  const countFrames = (f: Frames) => {
    let last = performance.now();
    const tick = (now: number) => {
      f.list.push(Math.round((now - last) * 10) / 10);
      last = now;
      frameLoop = requestAnimationFrame(tick);
    };
    frameLoop = requestAnimationFrame(tick);
  };
  const stopFrames = () => {
    cancelAnimationFrame(frameLoop);
    frames = null;
  };

  /**
   * Puts the layer back as it was, over `ms` (0: at once): a CSS transition of the layer's own
   * `scale` and `translate`, as a swipe snapping back (compositor only; lib/motion/runtime's
   * migration map leaves those to CSS).
   */
  const release = (ms: number) => {
    const el = target;
    target = null;
    if (!el) return;
    const transition = el.style.transition;
    if (ms > 0 && el.isConnected) {
      // On the runtime's `out` curve (CURVES.out)
      const curve = 'cubic-bezier(0.33, 1, 0.68, 1)';
      el.style.transition = `scale ${ms}ms ${curve}, translate ${ms}ms ${curve}`;
    }
    el.style.scale = before.scale;
    el.style.translate = before.translate;
    // The origin and transition as they were once that's done (a closing layer is gone by then).
    setTimeout(() => {
      if (target === el) return;
      el.style.transition = transition;
      el.style.transformOrigin = before.origin;
    }, ms);
  };

  await Back.addListener('backStarted', ({ list }) => {
    gesture = true;
    clearTimeout(timer);
    frames = { list: [], events: 0 };
    const kept = (globalThis.__predictiveBack ??= []);
    kept.push(frames);
    if (kept.length > KEEP) kept.shift();
    countFrames(frames);
    release(0);
    // The bar's picture is laid over it natively: the page's own goes with the WebView otherwise.
    if (list) hideBar(true);
    if (list || reducedMotion()) return;
    const el = peekTarget();
    if (!el) return;
    target = el;
    before = {
      scale: el.style.scale,
      translate: el.style.translate,
      origin: el.style.transformOrigin,
    };
    // A sheet on the bottom edge shrinks toward it, anything else toward its middle.
    const box = el.getBoundingClientRect();
    el.style.transformOrigin = box.bottom >= innerHeight - 2 ? '50% 100%' : '50% 50%';
  });
  await Back.addListener('backProgress', ({ progress, edge }) => {
    if (frames) frames.events++;
    const el = target;
    if (!el) return;
    const s = peekStyle(
      progress,
      edge,
      el.getBoundingClientRect().width / Number(el.style.scale || 1),
    );
    el.style.scale = s.scale;
    el.style.translate = s.translate;
  });
  // The list peek cancelled and back in place: the bar shows again, then the picture goes.
  await Back.addListener('listSettled', () => {
    hideBar(false);
    void afterPaint().then(() => Back.painted());
  });
  await Back.addListener('backCancelled', () => {
    gesture = false;
    stopFrames();
    release(200);
    still();
  });
  await Back.addListener('backInvoked', ({ canGoBack, list }) => {
    gesture = false;
    // A few frames of the close after the commit too
    const f = frames;
    setTimeout(() => {
      if (frames === f) stopFrames();
    }, 400);
    release(220);
    // A layer without a history entry of its own (a tablet's dialog) closes first, as at the start.
    if (!list && openLayers() > 0 && !page.state.layers?.length && backAtStart()) return;
    if (canGoBack) {
      void goBack();
      if (list)
        void listDrawn().then(async () => {
          hideBar(false);
          await afterPaint();
          await Back.painted();
        });
    } else if (!backAtStart()) void app.minimizeApp();
  });

  // Backgrounded: the native side drops its snapshots; a gesture cut short is over.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    clearTimeout(timer);
    gesture = false;
    stopFrames();
    release(0);
    hideBar(false);
  });
  sync();
  // In use (the emulator test checks it; gestures' frame times go in it)
  globalThis.__predictiveBack ??= [];
}

/** The page's own bar hidden (its picture stands in for it) or shown again */
function hideBar(hidden: boolean) {
  const el = bar();
  if (el) el.style.visibility = hidden ? 'hidden' : '';
}

/** Back has landed, the page it went to is loaded and its frame drawn */
async function listDrawn() {
  await landed();
  for (let i = 0; i < 120 && navigating.to; i++)
    await new Promise((resolve) => setTimeout(resolve, 16));
  await afterPaint();
}
