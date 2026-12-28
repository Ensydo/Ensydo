/**
 * Resting the mouse on something (a link: its menu, the task it goes to). It has to come there: what
 * comes to a mouse lying still (a link just written, a card just opened, a list scrolled) gets its
 * `pointerover` too, and a card came up over the description being written, which then took the
 * Escape (xDzlhfj8). There it waits for the mouse to move.
 */

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>;
const same = (a: Point, b: Point) => a.clientX === b.clientX && a.clientY === b.clientY;

/** Where the mouse last moved to */
let last: Point | undefined;
if (typeof window !== 'undefined')
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'mouse') last = { clientX: e.clientX, clientY: e.clientY };
    },
    { capture: true, passive: true },
  );

/**
 * Calls `rested` once the mouse has rested on `el` for `ms`; `over` is the `pointerover` that says
 * it's there. Returns what calls it off (the mouse leaving, a click).
 */
export function restOn(over: PointerEvent, el: Element, ms: number, rested: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    timer = setTimeout(() => {
      if (el.isConnected && el.matches(':hover')) rested();
    }, ms);
  };
  // (`pointerover` comes before its own `pointermove`: at the same place, the mouse didn't move.)
  if (!last || !same(last, over)) {
    rest();
    return () => clearTimeout(timer);
  }
  const from = last;
  const moved = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || same(from, e)) return;
    stop();
    if (!e.buttons && el.contains(e.target as Node | null)) rest();
  };
  const stop = () => window.removeEventListener('pointermove', moved, true);
  window.addEventListener('pointermove', moved, { capture: true, passive: true });
  return () => {
    stop();
    clearTimeout(timer);
  };
}
