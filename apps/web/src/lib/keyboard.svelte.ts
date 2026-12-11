import { untrack } from 'svelte';
import { isNative } from '#lib/native/platform.js';

/**
 * The Android app's WebView opens the keyboard on any `focus()` of a field, not only within a tap
 * (checked on the emulator's WebView). So a sheet there can take the focus once it has
 * slid in, instead of `primeKeyboard` during the tap: the WebView resizes for the keyboard as it
 * starts to rise, and a resize during the slide froze the screen for ~75 ms on a Galaxy S23.
 */
export const keyboardOnFocus = isNative;

/** Chromium's VirtualKeyboard API (not in TypeScript's DOM types yet) */
type VirtualKeyboard = EventTarget & { overlaysContent: boolean; boundingRect: DOMRect };
const vk = (): VirtualKeyboard | undefined =>
  (navigator as Navigator & { virtualKeyboard?: VirtualKeyboard }).virtualKeyboard;

/**
 * Phones only open the on-screen keyboard when a field gets focus during the tap itself. A sheet
 * renders its field a moment later, so this focuses a hidden stand-in right away; once the sheet's
 * field takes focus, the keyboard stays up and the stand-in goes.
 *
 * Where the browser supports it, the keyboard also overlays the page from now on (until
 * `releaseKeyboard`), so `KeyboardInset` learns its height as it starts to open, not after.
 */
export function primeKeyboard() {
  const k = vk();
  if (k) k.overlaysContent = true;
  const before = document.activeElement;
  const el = document.createElement('input');
  if (before instanceof HTMLElement) primedFrom.set(el, before);
  el.setAttribute('aria-hidden', 'true');
  el.tabIndex = -1;
  // 16px, so iOS doesn't zoom in.
  el.style.cssText =
    'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;pointer-events:none';
  document.body.append(el);
  el.focus({ preventScroll: true });
  // Removing a focused element blurs it, which must not run this a second time.
  const drop = () => {
    el.removeEventListener('blur', drop);
    el.remove();
  };
  el.addEventListener('blur', drop, { once: true });
  setTimeout(drop, 2000);
}

/** The primer's field → what had the focus before it */
const primedFrom = new WeakMap<Element, HTMLElement>();

/** What has the focus, seen past primeKeyboard's stand-in field (e.g. the button that opened a sheet) */
export function focusOwner(): Element | null {
  const active = document.activeElement;
  return (active && primedFrom.get(active)) ?? active;
}

/** The page resizes for the keyboard again, as everywhere else in the app. */
export function releaseKeyboard() {
  const k = vk();
  if (k) k.overlaysContent = false;
}

const REMEMBERED = 'ensydo:keyboard-top';

/** Where the keyboard was last time (at this window width) */
function remembered() {
  try {
    const r = JSON.parse(localStorage.getItem(REMEMBERED) ?? 'null') as {
      width: number;
      top: number;
    } | null;
    return r?.width === innerWidth ? r.top : null;
  } catch {
    return null;
  }
}

/**
 * The page is resized for the keyboard while held, even if something set it to overlay (the
 * search's `primeKeyboard`). With `interactive-widget=resizes-content` (app.html), fixed elements
 * then end where the keyboard starts by themselves. Brave reports the keyboard 48 px too high
 * while it overlays (its hidden bottom toolbar counted in), but resizes the page correctly.
 */
export function holdKeyboardResize() {
  const k = vk();
  if (!k) return () => {};
  const before = k.overlaysContent;
  k.overlaysContent = false;
  return () => {
    k.overlaysContent = before;
  };
}

/** The keyboard's top as the visual viewport tells it (null: none) */
const readViewportTop = () => {
  const vv = window.visualViewport;
  if (!vv) return null;
  const bottom = vv.offsetTop + vv.height;
  return innerHeight - bottom > 80 ? Math.round(bottom) : null;
};
/** `readViewportTop` as of the visual viewport's last change */
let viewportTop: number | null = null;
if (typeof window !== 'undefined' && window.visualViewport) {
  const vv = window.visualViewport;
  const seen = () => (viewportTop = readViewportTop());
  seen();
  vv.addEventListener('resize', seen);
  vv.addEventListener('scroll', seen);
}

/**
 * Where the on-screen keyboard starts, in CSS pixels from the top of the window, for a sheet that
 * sits on it; null while there's none. Measured from the top because Brave hides its bottom
 * toolbar as the keyboard opens, which makes the window taller but leaves the keyboard's top where
 * it is.
 *
 * The browser only reports the keyboard once it's up, so the last position (per window width) is
 * remembered and used right away the next time: the sheet can go straight to its place. Only while
 * `start` has been called (and until its cleanup runs).
 */
export class KeyboardTop {
  current = $state<number | null>(null);

  /** `guess`: start at the remembered place (the keyboard is opening right now). */
  start(guess = true) {
    const set = (top: number | null) => {
      this.current = top;
      if (top === null) return;
      try {
        localStorage.setItem(REMEMBERED, JSON.stringify({ width: innerWidth, top }));
      } catch {
        // Not remembered; it waits for the keyboard next time.
      }
    };

    const k = vk();
    if (k?.overlaysContent) {
      if (guess) this.current = remembered();
      const update = () => {
        const r = k.boundingRect;
        set(r.height > 0 ? Math.round(r.y) : null);
      };
      k.addEventListener('geometrychange', update);
      return () => {
        k.removeEventListener('geometrychange', update);
        this.current = null;
      };
    }
    // Without the VirtualKeyboard API: the visible part of the page ends where the keyboard starts.
    const vv = window.visualViewport;
    if (!vv) return () => {};
    const update = () => set((viewportTop = readViewportTop()));
    // Where it last reported, not measured now: reading it lays the page out, and a phone's task
    // card starts this in the tap that opens it, its details just built (VRJNLnt6).
    set(viewportTop);
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      this.current = null;
    };
  }
}

/**
 * How much shorter the page is than the screen: on phones, mostly an on-screen keyboard
 * (app.html resizes the content for it). Motions that leave out what's out of sight count this
 * as in sight: the keyboard may go away as they run (a new task's card closing), and the page
 * grows back under it (rows left out waited where they were, a gap above them).
 */
export const hiddenBelow = () => Math.max(0, screen.height - innerHeight);

/** The window's height without a keyboard: the tallest it has been at this width */
let tallest = { width: 0, height: 0 };
const measureTallest = () => {
  if (tallest.width !== innerWidth) tallest = { width: innerWidth, height: innerHeight };
  else tallest.height = Math.max(tallest.height, innerHeight);
};
/**
 * A touch screen's page got shorter while a field has the focus: the keyboard resized it, and
 * where it ends now is remembered for `keyboardTopGuess` (whatever field it came for: + places a
 * new task's card by it, YHRwKuaI).
 */
const keyboardResized = () => {
  measureTallest();
  const typing = document.activeElement?.matches('input, textarea, [contenteditable="true"]');
  if (document.documentElement.dataset.pointer !== 'touch' || !typing) return;
  if (tallest.height - innerHeight > 80) rememberKeyboardTop(innerHeight);
};
if (typeof window !== 'undefined') {
  measureTallest();
  addEventListener('resize', keyboardResized);
}

/**
 * How tall the window is without the on-screen keyboard (CSS px). Not `innerHeight` when asked: on
 * a slow phone the keyboard the tap primed may have resized the page already (CI's emulator,
 * 2uhJkMQM).
 */
export function heightWithoutKeyboard() {
  measureTallest();
  return tallest.height;
}

const RESIZED = 'ensydo:keyboard-resized-top';

/**
 * Where the page ended the last time the keyboard resized it (at this window width), in CSS
 * pixels from the window's top; null if it never did. The browser resizes the page only once the
 * keyboard is (nearly) up (Brave: 300–450 ms after the tap; the Android app as it starts to rise),
 * so something that sits on the keyboard can go there at once and doesn't wait behind it.
 */
export function keyboardTopGuess(): number | null {
  try {
    const r = JSON.parse(localStorage.getItem(RESIZED) ?? 'null') as {
      width: number;
      height?: number;
      top: number;
    } | null;
    // Same window too (its height without a keyboard): in a browser tab the page starts lower
    // than in full screen, and a top saved in one put things ~75 px off in the other.
    return r?.width === innerWidth &&
      (r.height ?? heightWithoutKeyboard()) === heightWithoutKeyboard()
      ? r.top
      : null;
  } catch {
    return null;
  }
}

/**
 * Phones: where an on-screen keyboard that's coming will start once it's up (`keyboardTopGuess`),
 * in px from the window's top. Null when there's none to wait for: up already (the page has
 * resized for it), or none seen at this width (a hardware keyboard, a desktop's window).
 */
export function keyboardComing(): number | null {
  if (heightWithoutKeyboard() - innerHeight > 80) return null;
  return keyboardTopGuess();
}

/** The keyboard has resized the page to end at `top` (px from the window's top). */
export function rememberKeyboardTop(top: number) {
  try {
    localStorage.setItem(
      RESIZED,
      JSON.stringify({ width: innerWidth, height: heightWithoutKeyboard(), top }),
    );
  } catch {
    // Not remembered: next time it waits for the keyboard.
  }
}

/**
 * The keyboard's motion as the OS tells it when it starts (the Android app: ImeMotion.kt, event
 * `ime`; iOS could send the same from keyboardWillShow): where its top ends in the page (null:
 * going away), how long it takes and its easing (Android's own curve, as CSS `linear()`). Null in
 * a browser, which only learns where the keyboard is once it's up. `at`: when it came
 * (performance.now()), so a consumer moving now can tell whether it's this motion.
 */
export const imeMotion = $state<{
  current: { top: number | null; ms: number; easing: string; at: number } | null;
}>({ current: null });

/** `linear()` needs WebView 113; older ones get the IME's usual shape */
const linearOk = () =>
  typeof CSS !== 'undefined' && CSS.supports('animation-timing-function', 'linear(0, 1)');

type ImeMotion = NonNullable<typeof imeMotion.current>;
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const imeHeard = new Set<(m: ImeMotion) => void>();
/** Calls `fn` as the app's keyboard starts each motion from now on (`imeMotion`); returns the end */
export function onIme(fn: (m: ImeMotion) => void) {
  imeHeard.add(fn);
  return () => void imeHeard.delete(fn);
}

export function imeStarted(e: { top: number | null; ms: number; curve: number[] }) {
  const easing =
    e.curve.length > 1 && linearOk()
      ? `linear(${e.curve.join(', ')})`
      : 'cubic-bezier(0.2, 0, 0, 1)';
  // A floating or split keyboard covers no bottom edge: its top is the page's bottom (no keyboard).
  const top = e.top !== null && e.top < heightWithoutKeyboard() - 80 ? e.top : null;
  // (A motion the user drives, like a swipe, has no duration of its own: -1 or 0.)
  imeMotion.current = { top, ms: e.ms > 0 ? e.ms : 250, easing, at: performance.now() };
  for (const fn of imeHeard) fn(imeMotion.current);
  // Where it ends, for what opens on it next time (`keyboardTopGuess`): with the keyboard over
  // the page (holdOverlay) the page never resizes, which is where it was remembered otherwise.
  if (top !== null) rememberKeyboardTop(top);
}

/**
 * Who lays the keyboard over the page instead of shrinking it: the Android app (ImeMotion.hold,
 * `keyboardOverlay`), or the motion lab's stand-in for it. Null in a browser: there the page
 * resizes for the keyboard.
 */
let overlayHost: ((on: boolean) => void) | null = null;
/** Set by the app's start (native/index.ts) and by the motion lab's stage */
export function setOverlayHost(host: ((on: boolean) => void) | null) {
  overlayHost = host;
}
/** Something lays the keyboard over the page here (the app) */
export const hasOverlayHost = () => overlayHost !== null;
/** Holders of the overlay (the floating search, task cards): it ends once the last lets go */
let overlayHolds = 0;
let overlayOff = 0;
/** The keyboard overlays the page now (`holdOverlay`), and `imeMotion` says where it is */
export const keyboardOverlaid = $state({ current: false });

/**
 * The keyboard slides over the page instead of shrinking it, while held (the Android app). A
 * WebView shrunk at the keyboard's start, at once to its end: what the keyboard hadn't covered yet
 * showed the window's background, an opaque band under the card while the keyboard rose, and the
 * list re-laid out behind it (VmUyOShd, bVTloLMN). Held, nothing behind changes; what sits on the
 * keyboard moves with `imeMotion` itself. Returns the release, or null where there's no host.
 *
 * Let go while the keyboard is up, the page keeps the overlay until the keyboard has gone (or a
 * moment, if it doesn't): a card closing with the keyboard up, the next one opening (+ again), or
 * the page shrinking under the keyboard as it leaves, aren't worth a resize.
 */
export function holdOverlay(): (() => void) | null {
  const host = overlayHost;
  if (!host) return null;
  clearTimeout(overlayOff);
  // (Read without tracking: a card holds it from an effect, which mustn't rerun on it.)
  if (overlayHolds++ === 0 && !untrack(() => keyboardOverlaid.current)) {
    keyboardOverlaid.current = true;
    host(true);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--overlayHolds > 0) return;
    const off = () => {
      if (overlayHolds > 0 || !untrack(() => keyboardOverlaid.current)) return;
      // (Still up: once it has gone, as `imeStarted` hears it, or in 1.5 s.)
      if (imeMotion.current?.top != null && performance.now() - waitedFrom < 1500) {
        overlayOff = window.setTimeout(off, 100);
        return;
      }
      keyboardOverlaid.current = false;
      host(false);
    };
    const waitedFrom = performance.now();
    clearTimeout(overlayOff);
    overlayOff = window.setTimeout(off, 0);
  };
}
