import { slowed } from '#lib/animation-speed.js';
import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { CURVES, REST } from '#lib/motion/runtime/plan.js';
import { play, stop } from '#lib/motion/runtime/play.js';

/**
 * A card swiped away (the activity card, M83wwDip; the crash card, 8hkzzCvi): it follows the
 * finger (or the mouse) on one axis, sideways or `off` (up for a card at the top, down for one at
 * the bottom; the other way it only gives a little), fading as it goes. Let go far or fast enough,
 * it flies off that way (`fling`, its outro) and `dismiss` runs; otherwise it goes back home, both
 * from where it's drawn. `hold` holds the card's time while a finger has it. The element given
 * needs `touch-action: none` where it's touched, or the page scrolls instead.
 */
export function swipeAway(o: {
  el: () => HTMLElement | undefined;
  /** Which way it goes off besides sideways (read at each swipe: a card may move) */
  off: 'up' | 'down' | (() => 'up' | 'down');
  hold: (on: boolean) => void;
  dismiss: () => void;
  /** A press on these starts no swipe (a close button) */
  skip?: string;
  /** The motion keys' prefix */
  key: string;
}) {
  const SLOP = 8;
  /** +1 when going off is down the screen (fixed when a swipe starts) */
  const off = () => ((typeof o.off === 'function' ? o.off() : o.off) === 'down' ? 1 : -1);
  let sign = off();
  let swipe: { x: number; y: number; id: number; axis: 'x' | 'y' | null; t: number } | null = null;
  /** Where it's drawn while the finger has it, and how fast it went last (px/ms) */
  let at = { x: 0, y: 0, opacity: 1, v: 0 };
  /** Let go away: the outro carries it on from there */
  let flung: { x: number; y: number; opacity: number; v: number } | null = null;
  /** A swipe just ended: the click it makes mustn't act */
  let swallowClick = false;

  function place(el: HTMLElement, x: number, y: number) {
    const r = el.getBoundingClientRect();
    const opacity = Math.max(
      0,
      1 - Math.max(Math.abs(x) / r.width, Math.max(0, sign * y) / (r.height * 1.5)),
    );
    at = { ...at, x, y, opacity };
    el.style.translate = `${x}px ${y}px`;
    el.style.opacity = String(opacity);
  }

  function home(el: HTMLElement) {
    const from = { ...REST, tx: at.x, ty: at.y, opacity: at.opacity };
    el.style.translate = '';
    el.style.opacity = '';
    at = { x: 0, y: 0, opacity: 1, v: 0 };
    if (reducedMotion()) return;
    play(el, {
      key: `${o.key}-home`,
      kind: 'move',
      from,
      to: REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    });
  }

  return {
    down(e: PointerEvent) {
      const el = o.el();
      if (swipe || !el || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (o.skip && (e.target as Element).closest(o.skip)) return;
      // From where it's drawn (it may still be going home).
      const going = stop(el);
      if (going) {
        // (It stands drawn there as its own style: the swipe goes on by `translate` from here.)
        el.style.transform = el.style.opacity = '';
      }
      const parts = going
        ? [going.tx, going.ty]
        : getComputedStyle(el).translate.split(' ').map(parseFloat);
      at = { x: parts[0] || 0, y: parts[1] || 0, opacity: 1, v: 0 };
      if (at.x || at.y) place(el, at.x, at.y);
      sign = off();
      swipe = {
        x: e.clientX - at.x,
        y: e.clientY - at.y,
        id: e.pointerId,
        axis: null,
        t: e.timeStamp,
      };
    },
    move(e: PointerEvent) {
      const el = o.el();
      if (!swipe || e.pointerId !== swipe.id || !el) return;
      const dx = e.clientX - swipe.x;
      const dy = e.clientY - swipe.y;
      if (!swipe.axis) {
        if (Math.hypot(dx - at.x, dy - at.y) < SLOP && !at.x && !at.y) return;
        swipe.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        o.hold(true);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic events (the motion stage) have no active pointer; it still follows.
        }
      }
      const before = swipe.axis === 'x' ? at.x : at.y;
      const x = swipe.axis === 'x' ? dx : 0;
      const y = swipe.axis === 'y' ? (sign * dy > 0 ? dy : dy / 4) : 0;
      place(el, x, y);
      const dt = Math.max(1, e.timeStamp - swipe.t);
      at.v = ((swipe.axis === 'x' ? x : y) - before) / dt;
      swipe.t = e.timeStamp;
    },
    up(e: PointerEvent) {
      const el = o.el();
      if (!swipe || e.pointerId !== swipe.id || !el) return;
      const axis = swipe.axis;
      swipe = null;
      if (!axis) return;
      swallowClick = true;
      setTimeout(() => (swallowClick = false));
      const r = el.getBoundingClientRect();
      const d = axis === 'x' ? at.x : sign * at.y;
      const v = axis === 'x' ? at.v : sign * at.v;
      const far = axis === 'x' ? Math.abs(d) > r.width * 0.35 : d > r.height * 0.5;
      const fast = axis === 'x' ? Math.abs(v) > 0.5 && Math.sign(v) === Math.sign(d) : v > 0.5;
      if (e.type !== 'pointercancel' && d && (far || fast)) {
        flung = { ...at };
        o.dismiss();
        return;
      }
      o.hold(false);
      home(el);
    },
    /** onclickcapture: the click a swipe ends with does nothing */
    click(e: MouseEvent) {
      if (!swallowClick) return;
      e.preventDefault();
      e.stopPropagation();
    },
    /**
     * The outro when it was flung: on from where it was let go, out of sight that way, at about
     * the speed it went. Null when it wasn't (the card's own outro then).
     */
    fling(node: Element): { duration: number } | null {
      const from = flung;
      flung = null;
      if (!from) return null;
      if (reducedMotion()) return { duration: 0 };
      // (Where it is at home: its box without the swipe.)
      const r = node.getBoundingClientRect();
      const left = r.left - from.x;
      const top = r.top - from.y;
      const dx =
        from.x > 0
          ? innerWidth - left + 24 - from.x
          : from.x < 0
            ? -(left + r.width) - 24 - from.x
            : 0;
      const dy = from.x
        ? 0
        : sign > 0
          ? innerHeight - top + 24 - from.y
          : -(top + r.height) - 24 - from.y;
      // cubicOut starts at 3× its average speed: about as fast as the finger went.
      const speed = Math.max(Math.abs(from.v), 0.3);
      const duration = Math.min(
        MOTION.move,
        Math.max(MOTION.popOut, (3 * Math.hypot(dx, dy)) / speed),
      );
      play(node as HTMLElement, {
        key: `${o.key}-fling`,
        kind: 'leave',
        from: { ...REST, opacity: from.opacity },
        to: { ...REST, tx: dx, ty: dy, opacity: 0 },
        duration,
        delay: 0,
        curve: CURVES.out,
      });
      return { duration: slowed(duration) };
    },
  };
}
