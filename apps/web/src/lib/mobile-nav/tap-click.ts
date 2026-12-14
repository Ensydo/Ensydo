/**
 * The click that may follow a finger lifting from + at (x, y) (which already added): swallowed,
 * so it doesn't close the sheet opening under it. Only that click: where the finger lifted, and
 * before the next press; a tap elsewhere, or the next one, is a tap. So is the mousedown a touch
 * browser sends before it: it would move the focus to + and take it from the field
 * `primeKeyboard` just focused, and no keyboard came (cjdRIi5y: the card opened under where the
 * keyboard rose).
 *
 * Not ended by a short timer: the click comes once the lift's own work is done, and on a slow
 * phone opening the card took longer than the 300 ms that once ended this. The click then got
 * through to the card's Save, now where + was, and the new task closed at once (zm7bSIdc). The
 * next press ends it (its click is its own), or `LAST_MS` without one (no click came: Android's
 * WebView sends none for a tap whose finger slid a few px).
 */
export function swallowTapClick(x: number, y: number, on: EventTarget = window) {
  const near = (e: Event) => {
    const m = e as MouseEvent;
    return Math.hypot(m.clientX - x, m.clientY - y) <= 24;
  };
  const keepFocus = (e: Event) => {
    if (near(e)) e.preventDefault();
  };
  const swallow = (e: Event) => {
    if (!near(e)) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  const timer = setTimeout(() => stop(), LAST_MS);
  const stop = () => {
    clearTimeout(timer);
    on.removeEventListener('mousedown', keepFocus, CAPTURE);
    on.removeEventListener('click', swallow, CAPTURE);
    on.removeEventListener('pointerdown', stop, CAPTURE);
  };
  on.addEventListener('mousedown', keepFocus, CAPTURE);
  on.addEventListener('click', swallow, CAPTURE);
  on.addEventListener('pointerdown', stop, CAPTURE);
  return stop;
}

/** How long a tap's click is waited for at most, if no new press comes first */
export const LAST_MS = 1500;

/** (An object: a bare `true` doesn't remove a capturing listener from Node's EventTarget, the tests') */
const CAPTURE = { capture: true };
