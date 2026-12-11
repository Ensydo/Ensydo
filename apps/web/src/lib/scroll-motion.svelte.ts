/**
 * How the app scrolls by itself: our own scroll (`glideScroll`), timed by a Web Animation on the
 * motion tokens (so the debug speed and Pause apply), in whole device pixels on every frame, one
 * per scroller (a new one, or the user's own scroll, ends the one running), and a promise for its
 * end.
 */
import { EASE, MOTION, reducedMotion } from './motion.svelte.js';

/** A length in whole device pixels */
export const devicePx = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;

/** The glide running on each scroller, to end it */
const running = new WeakMap<Element, () => void>();

/** Ends the glide running on `el` (it stays where it is) */
export function stopGlide(el: Element) {
  running.get(el)?.();
}

type To = { top?: number; left?: number };

/**
 * Scrolls `el` to `to` (`top` and/or `left`, clamped to what it can scroll) by our own glide:
 * `MOTION.panel`, and up to as long again for long ways, `EASE.inOut`; in whole device pixels
 * on every frame. Its clock is a Web Animation on `el` with no keyframes, so the debug speed and
 * Pause slow and stop it too. The user's own scroll (wheel, touch, keys on `el`), another glide
 * on `el` (`stopGlide`) or, with a fixed `to`, anything else scrolling it meanwhile ends it where
 * it is (live: only those two, below). Resolves once it has ended.
 *
 * `to` as a function: where to is measured again on every frame (and a few frames after, until
 * it holds still), for a place that moves while the list scrolls there. Rows far away are laid
 * out at a placeholder's height until they come near (layout.css, content-visibility): they grow
 * on the way, and a target taken at the start came out short by all they grew, 1783 px on a
 * phone in a copy of the Agents list (8qlEJrtB).
 *
 * Those rows growing above what's in sight make the browser scroll by as much, to keep what's in
 * sight where it was (scroll anchoring). That's not someone else: the glide goes on from there,
 * the shift blended out over the rest of the way. Taken for someone else's scroll, it stopped the
 * glide every few frames, and a task followed after a move (Undo's Show) was reached in steps, a
 * long way up not at all (nmwSkLTq). Live, every move is taken for the list's own: what the
 * browser moved it by can't be told from the scroller's size or the target (rows above growing as
 * much as others shrink, chunks of a big list built and dropped on the way, WindowedRows), and
 * taken for someone else's, Go to › a section of a big list stopped thousands of px short
 * (u6f80Cye). The user's own scroll ends it by its input (below), another glide by `stopGlide`.
 */
export function glideScroll(el: HTMLElement, to: To | (() => To)): Promise<void> {
  stopGlide(el);
  const from = { top: el.scrollTop, left: el.scrollLeft };
  const live = typeof to === 'function';
  /** The target is past the end, which can still move (the rows below growing too) */
  let short = false;
  // (An axis not given: where it was, or where it was going.)
  const where = (was = from) => {
    const at = typeof to === 'function' ? to() : to;
    const max = { top: el.scrollHeight - el.clientHeight, left: el.scrollWidth - el.clientWidth };
    short = (at.top ?? 0) > max.top + 1 || (at.left ?? 0) > max.left + 1;
    return {
      top: devicePx(Math.min(max.top, Math.max(0, at.top ?? was.top))),
      left: devicePx(Math.min(max.left, Math.max(0, at.left ?? was.left))),
    };
  };
  let target = where();
  // The way to go, which shrinks as the clock runs, wherever the target moves meanwhile.
  const way0 = { top: target.top - from.top, left: target.left - from.left };
  const way = Math.max(Math.abs(way0.top), Math.abs(way0.left));
  if (way < 1 / devicePixelRatio && !live) return Promise.resolve();
  if (reducedMotion() && !live) {
    el.scrollTo({ ...target, behavior: 'instant' });
    return Promise.resolve();
  }
  const screens = way / Math.max(1, el.clientHeight || innerHeight);
  // motion-exception: an animation of nothing, only its eased clock (the scroll follows it)
  const clock = el.animate([], {
    duration:
      reducedMotion() || way < 1 / devicePixelRatio
        ? 0
        : MOTION.panel * (1 + Math.min(1, Math.max(0, screens - 1) / 3)),
    easing: EASE.inOut,
    fill: 'forwards',
  });
  // Snapping would pull it to a snap point on every frame.
  const snap = el.style.scrollSnapType;
  el.style.scrollSnapType = 'none';
  let last = { ...from };
  /** The scroller's size as last seen, and its progress: what scroll anchoring moved is told by them */
  let size = { top: el.scrollHeight, left: el.scrollWidth };
  let lastP = 0;
  /** Scroll anchoring's shifts, blended out by the end (see above) */
  const bias = { top: 0, left: 0 };
  let frame = 0;
  /** Live: frames after the clock ran out, the target held still for (it's there at 2), and in all */
  let still = 0;
  let after = 0;
  /** The clock has run out */
  let ran = false;
  return new Promise((resolve) => {
    const end = () => {
      if (running.get(el) !== end) return;
      running.delete(el);
      cancelAnimationFrame(frame);
      clock.cancel();
      el.style.scrollSnapType = snap;
      for (const [type, fn] of mine) el.removeEventListener(type, fn);
      resolve();
    };
    const mine: [string, () => void][] = ['wheel', 'touchstart', 'pointerdown', 'keydown'].map(
      (type) => [type, end],
    );
    for (const [type, fn] of mine) el.addEventListener(type, fn, { passive: true });
    running.set(el, end);
    const step = () => {
      const moved = { top: el.scrollTop - last.top, left: el.scrollLeft - last.left };
      const was = target;
      if (live) target = where(was);
      // Scrolled by someone else meanwhile: theirs. (Not the list keeping what's in sight where it
      // was as rows above it grew or shrank; live, any move: above.)
      const by = { top: target.top - was.top, left: target.left - was.left };
      const grew = { top: el.scrollHeight - size.top, left: el.scrollWidth - size.left };
      size = { top: el.scrollHeight, left: el.scrollWidth };
      // The browser keeping what's in sight in place as what's above it grew or shrank: at most
      // as far as the scroller changed size, the same way.
      const anchored = (m: number, g: number) =>
        Math.abs(m) > 1 && Math.sign(m) === Math.sign(g) && Math.abs(m) <= Math.abs(g) + 1;
      // (Live: the list's own, whatever it was, above.)
      const ours = (m: number, g: number) => Math.abs(m) > 1 && (live || anchored(m, g));
      if (
        (Math.abs(moved.top) > 1 && !ours(moved.top, grew.top)) ||
        (Math.abs(moved.left) > 1 && !ours(moved.left, grew.left))
      )
        return end();
      // The list's own: on from where that put it, the shift gone by the end.
      const rest = Math.max(1e-3, 1 - lastP);
      if (ours(moved.top, grew.top)) bias.top += (moved.top - by.top) / rest;
      if (ours(moved.left, grew.left)) bias.left += (moved.left - by.left) / rest;
      // (Ran out: the clock goes at once, not held over the list while it settles.)
      if (!ran && clock.playState === 'finished') {
        ran = true;
        clock.cancel();
      }
      const p = ran ? 1 : (clock.effect?.getComputedTiming().progress ?? 1);
      lastP = p;
      const at = {
        top: devicePx(target.top - (way0.top - bias.top) * (1 - p)),
        left: devicePx(target.left - (way0.left - bias.left) * (1 - p)),
      };
      el.scrollTo({ ...at, behavior: 'instant' });
      last = { top: el.scrollTop, left: el.scrollLeft };
      if (ran) {
        if (!live) return end();
        // There once it holds still (what came into sight is laid out), or as far as it goes
        // (held at the end: a little longer, the rows below may still grow).
        still = Math.abs(by.top) < 1 && Math.abs(by.left) < 1 ? still + 1 : 0;
        if (still >= (short ? 6 : 2) || ++after > 30) return end();
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  });
}

/** The nearest element around `el` that scrolls along `axis` (or null) */
export function scrollerOf(el: Element, axis: 'y' | 'x' = 'y'): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    const overflow = axis === 'y' ? s.overflowY : s.overflowX;
    const room = axis === 'y' ? p.scrollHeight > p.clientHeight : p.scrollWidth > p.clientWidth;
    if (/auto|scroll/.test(overflow) && room) return p;
  }
  return null;
}

type Block = 'start' | 'center' | 'end' | 'nearest';

/** Where `scroller` would scroll to bring `el` in along one axis, like `scrollIntoView` */
function along(
  scroller: HTMLElement,
  el: Element,
  block: Block,
  axis: 'y' | 'x',
  margin: [number, number],
) {
  const r = el.getBoundingClientRect();
  const b = scroller.getBoundingClientRect();
  const [start, size, at, view] =
    axis === 'y'
      ? [r.top - b.top - scroller.clientTop, r.height, scroller.scrollTop, scroller.clientHeight]
      : [r.left - b.left - scroller.clientLeft, r.width, scroller.scrollLeft, scroller.clientWidth];
  const [before, after] = margin;
  // Whole pixels, rounded so it's all in (scrollTop takes whole ones; with a text size other than
  // 16 px rows sit on fractions, and the rest left a quarter pixel of it out).
  const toStart = Math.floor(at + start - before);
  const toEnd = Math.ceil(at + start + size + after - view);
  if (block === 'start') return toStart;
  if (block === 'end') return toEnd;
  // In the middle of what the margins leave (a sheet over the list's bottom: above it)
  if (block === 'center') return at + start + size / 2 - (before + (view - before - after) / 2);
  // nearest: only if it's out of sight, by the side it's out on
  if (start - before < 0 || size + before + after > view) return toStart;
  if (start + size + after > view) return toEnd;
  return at;
}

/**
 * `el.scrollIntoView` by our glide: the scrollers
 * around it along each axis asked for. Scroll margins are read from `el`'s style. Resolves when
 * it's there. `instant`: there at once, no glide (a link the page started with: oK7mVfLD).
 */
export function reveal(
  el: HTMLElement,
  {
    block = 'nearest',
    inline,
    instant = false,
  }: { block?: Block; inline?: Block; instant?: boolean } = {},
): Promise<void> {
  const s = getComputedStyle(el);
  const px = (v: string) => parseFloat(v) || 0;
  const y = scrollerOf(el, 'y');
  const x = inline ? scrollerOf(el, 'x') : null;
  const ways: Promise<void>[] = [];
  const ys = [px(s.scrollMarginTop), px(s.scrollMarginBottom)] as [number, number];
  const xs = [px(s.scrollMarginLeft), px(s.scrollMarginRight)] as [number, number];
  // `nearest` by the side it's out on now, not again on the way: once in sight it would say
  // "stay", wherever the glide is.
  const side = (scroller: HTMLElement, b: Block, axis: 'y' | 'x', m: [number, number]) => {
    if (b !== 'nearest') return b;
    const to = along(scroller, el, 'nearest', axis, m);
    if (to === (axis === 'y' ? scroller.scrollTop : scroller.scrollLeft)) return null;
    return to === along(scroller, el, 'start', axis, m) ? 'start' : 'end';
  };
  const by = y && side(y, block, 'y', ys);
  const bx = x && side(x, inline!, 'x', xs);
  // Measured again on every frame: rows on the way grow as they come near (glideScroll).
  // (Gone meanwhile, its box is nowhere: where it was going.)
  const alongNow = (scroller: HTMLElement, b: Block, axis: 'y' | 'x', m: [number, number]) =>
    el.isConnected ? along(scroller, el, b, axis, m) : undefined;
  if (instant) {
    // (The board sideways first: the column's own scroller then measures the row where it is.)
    if (x && bx) {
      stopGlide(x);
      x.scrollLeft = along(x, el, bx, 'x', xs);
    }
    if (y && by) {
      stopGlide(y);
      y.scrollTop = along(y, el, by, 'y', ys);
    }
    return Promise.resolve();
  }
  if (x && x === y) {
    if (by || bx)
      ways.push(
        glideScroll(y, () => ({
          ...(by ? { top: alongNow(y, by, 'y', ys) } : {}),
          ...(bx ? { left: alongNow(x, bx, 'x', xs) } : {}),
        })),
      );
  } else {
    if (y && by) ways.push(glideScroll(y, () => ({ top: alongNow(y, by, 'y', ys) })));
    if (x && bx) ways.push(glideScroll(x, () => ({ left: alongNow(x, bx, 'x', xs) })));
  }
  return Promise.all(ways).then(() => {});
}
