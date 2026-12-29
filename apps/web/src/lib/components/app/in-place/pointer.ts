/**
 * Where a phone's menu opens (Xt2CW60h): under the button that opened it. Each menu opens one way
 * only, so there's always a place: no fresh press (a key, a shortcut) puts it mid-screen.
 */
let downOn: Element | null = null;
let at = 0;
/** Where on the screen (null: a key's click, which has no place) */
let point: { x: number; y: number } | null = null;

if (typeof window !== 'undefined') {
  const note = (e: MouseEvent) => {
    downOn = e.target as Element | null;
    at = performance.now();
    point = e.type === 'click' && !e.detail ? null : { x: e.clientX, y: e.clientY };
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

/** Where the buttons that opened a menu were pressed (pressedAt) */
const presses = new WeakMap<HTMLElement, { x: number; y: number }>();

/**
 * Where `el` was pressed when it opened its menu, if a finger or a mouse did: where the menu
 * belongs once `el` has left the screen (New in Browse's card, which closes as New opens).
 */
export const pressedAt = (el: HTMLElement) => presses.get(el) ?? null;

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
  if (el) {
    if (el === pressed && point) presses.set(el, point);
    else presses.delete(el);
  }
  return el ?? NOWHERE;
}
