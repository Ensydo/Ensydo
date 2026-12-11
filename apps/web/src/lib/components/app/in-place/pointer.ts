/**
 * Where a phone's menu opens (Xt2CW60h): under the button that opened it. Each menu opens one way
 * only, so there's always a place: no fresh press (a key, a shortcut) puts it mid-screen.
 */
let downOn: Element | null = null;
let at = 0;

if (typeof window !== 'undefined') {
  const note = (e: Event) => {
    downOn = e.target as Element | null;
    at = performance.now();
  };
  window.addEventListener('pointerdown', note, { capture: true });
  // The click itself too: a press can be lost (a scroller's), the button clicked is the one
  window.addEventListener('click', note, { capture: true });
}

/** A press this long ago still opened what opens now (a long-press's menu comes ~0.5 s in) */
const FRESH_MS = 1000;
const BUTTON = 'button, [role=button], [role=combobox], a';

/** Not on the page: InPlaceMenu puts a menu anchored to it in the middle of the screen */
const NOWHERE = typeof document !== 'undefined' ? document.createElement('span') : null;

/**
 * Where a menu opening now goes: under the button just pressed (or focused, by keys), or, when
 * that button is in a sheet, null: what opens from a sheet is a sheet too.
 */
export function anchorNow(): HTMLElement | null {
  const pressed =
    performance.now() - at < FRESH_MS ? downOn?.closest<HTMLElement>(BUTTON) : undefined;
  const focused =
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null;
  const el = pressed?.isConnected ? pressed : focused;
  if (el?.closest('[data-sheet]')) return null;
  return el ?? NOWHERE;
}
