/**
 * Phones: while a finger moves the list, its chrome steps back: the header's pill,
 * the bar at the bottom with its + and the jump menu's button fade to mostly see-through, so the
 * rows under them read; they stay so while the finger is on the screen and come back as soon as
 * it's up, a fling or not (Te60Nzzu: to 0.4, out in 90 ms, back in 160 ms). `<html data-chrome-moving>`
 * is on meanwhile; routes/islands.css, MobileNav.svelte and JumpMenu.svelte fade them by it.
 *
 * Only scrolls a finger drives: a touch on the list arms it until the finger's up. (Not a wheel:
 * with nothing held, it would come back between its ticks.) Scrolls the app makes (a card opening in place, a new list starting at its
 * top, Go to's jump to a section) don't fade anything: a tap's click disarms before they start.
 */

/** How far the list has to move before the chrome fades (a tap's jitter doesn't) */
export const MOVE_PX = 6;
/** How long after the last scroll (the finger up) the chrome comes back */
export const HOLD_MS = 0;
/** A finger up with nothing moved yet: how long a fling's first scroll may take */
export const GRACE_MS = 100;

const ATTR = 'data-chrome-moving';
const PANE = '[data-list-pane]';
const SCROLLER = '[data-list-pane] [data-glass-scroller]';

export interface ScrollChrome {
  /** A finger went down (true) or up (false) on the list */
  arm(down: boolean): void;
  /** A tap: what scrolls next is the app's, not the finger's */
  disarm(): void;
  /** The list's scroll (`on`: the element that scrolled) is now `top` px */
  scrolled(top: number, on?: unknown): void;
  stop(): void;
}

/**
 * The state alone: `set` flags the chrome away (true) or back, `phone()` whether it applies at all.
 */
export function scrollChrome(io: {
  set: (moving: boolean) => void;
  phone: () => boolean;
  later: (fn: () => void, ms: number) => unknown;
  cancel: (id: unknown) => void;
}): ScrollChrome {
  let armed = false;
  let down = false;
  let moving = false;
  /** Where this gesture's scroll started (null: not read yet) and the last one seen */
  let from: number | null = null;
  let fromOn: unknown = null;
  let timer: unknown = null;

  const show = (now: boolean) => {
    if (now === moving) return;
    moving = now;
    io.set(now);
  };
  const clear = () => {
    if (timer !== null) io.cancel(timer);
    timer = null;
  };
  const rest = () => {
    timer = null;
    // (A finger still on the screen keeps it away: it comes back once the finger's up)
    if (down) return;
    show(false);
    from = null;
    armed = false;
  };

  return {
    arm(now) {
      down = now;
      if (!now && moving) {
        // Let go after a move: back (HOLD_MS: at once, a fling's scrolls don't hold it)
        clear();
        timer = io.later(rest, HOLD_MS);
        return;
      }
      if (!now) {
        // Let go with nothing moved (a row swipe, a drag, a pull): what scrolls after isn't the
        // finger's, unless the fling's first scroll comes right away
        if (armed && !moving) {
          clear();
          timer = io.later(() => {
            timer = null;
            if (moving || down) return;
            armed = false;
            from = null;
          }, GRACE_MS);
        }
        return;
      }
      if (!moving) clear();
      if (!armed) {
        armed = true;
        from = null;
      }
    },
    disarm() {
      armed = false;
      down = false;
      from = null;
      clear();
      show(false);
    },
    scrolled(top, on) {
      if (!armed || !io.phone()) return;
      if (from === null || on !== fromOn) {
        from = top;
        fromOn = on;
      }
      if (!moving && Math.abs(top - from) < MOVE_PX) return;
      show(true);
      clear();
      timer = io.later(rest, HOLD_MS);
    },
    stop() {
      clear();
      show(false);
    },
  };
}

/** Wears it on the page: listens to the list's touches, taps and scroll */
export function wearScrollChrome(doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const root = doc.documentElement;
  const state = scrollChrome({
    set: (on) => {
      if (root.hasAttribute(ATTR) !== on) root.toggleAttribute(ATTR, on);
    },
    phone: () => root.hasAttribute('data-glass-phone'),
    later: (fn, ms) => win.setTimeout(fn, ms),
    cancel: (id) => win.clearTimeout(id as number),
  });

  // (Not the header, nor the jump menu: a slide onto one of its rows lets go with no click, and
  // the app's scroll it starts isn't the finger's)
  const inPane = (t: EventTarget | null) =>
    t instanceof win.Element &&
    !!t.closest(PANE) &&
    !t.closest('[data-page-top], [data-islands-jump], [data-jump-card]');
  const onUp = (e: TouchEvent) => {
    if (e.touches.length === 0) state.arm(false);
  };
  const onDown = (e: Event) => {
    if (!inPane(e.target)) return;
    state.arm(true);
    // (A row taken out of the page under the finger gets its touch's end, the document doesn't:
    // it would stay faded)
    for (const type of ['touchend', 'touchcancel'] as const)
      e.target!.addEventListener(type, onUp as EventListener, { once: true, passive: true });
  };
  const onClick = () => state.disarm();
  const onScroll = (e: Event) => {
    const t = e.target;
    // (The view's own scroll: a board's column, or the list's scroller; not a menu's, the panel's)
    // (and not the header's chips)
    if (t instanceof win.HTMLElement && t.closest(PANE)) {
      if (!t.closest('[data-page-top]')) state.scrolled(t.scrollTop, t);
    } else if (t === doc) {
      const s = doc.querySelector<HTMLElement>(SCROLLER);
      if (s) state.scrolled(s.scrollTop, s);
    }
  };

  const opts = { capture: true, passive: true };
  doc.addEventListener('touchstart', onDown, opts);
  doc.addEventListener('touchend', onUp, opts);
  doc.addEventListener('touchcancel', onUp, opts);
  doc.addEventListener('click', onClick, opts);
  doc.addEventListener('scroll', onScroll, opts);
  return () => {
    doc.removeEventListener('touchstart', onDown, opts);
    doc.removeEventListener('touchend', onUp, opts);
    doc.removeEventListener('touchcancel', onUp, opts);
    doc.removeEventListener('click', onClick, opts);
    doc.removeEventListener('scroll', onScroll, opts);
    state.stop();
  };
}
