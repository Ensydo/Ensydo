import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { tick } from '#lib/haptics.js';
import { slowed } from '#lib/animation-speed.js';
import { CURVES, REST, type Curve, type Frame as Pose } from '#lib/motion/runtime/plan.js';
import { play, settle, transformOf, type Playing } from '#lib/motion/runtime/play.js';

/**
 * "Pull down to search" (iaCy6q3W; like Things' Quick
 * Find): on a phone, in any view (zwPKuwNj) scrolled to its very top, a downward drag pulls at half the
 * finger's distance. Nothing on the page moves: the page dims and a search field drops in from
 * above the top edge (the "drop" look). Once the field has come all the way down (`ARM` of
 * travel) the search opens at once (a tick): the floating search, as the bar's Search opens it,
 * while the dropped field springs back up; let go
 * earlier, it only springs back. Only drags that start downward at scrollTop 0 take it:
 * horizontal ones (row swipes), upward ones (normal scrolling), drags a row's own gesture already
 * took, and anything over a sheet or dialog stay with their owners.
 *
 * The look is one function of the travel (`frame`): the drag writes it inline, springing back and
 * the hint's peek play it on the motion runtime between two of its frames (transform and opacity
 * only; the inline styles stay until the motion ends, so no frame at rest between).
 */
// (80, not 64: the search opened before a pull was meant, I4UGCqro; ~166 px of finger)
const ARM = 80;
const RESIST = 0.5;
const START = 6;
/** A finger still this long before it moves down is holding, not pulling */
const HELD_MS = 300;
/** How far the hint's peek pulls (the same share of `ARM` as ever: the hint looks the same) */
const PEEK = 50;
/** How dark the page gets under the dropped field */
const DIM = 0.14;
/** The peek: down (ms), held there, back up */
const PEEK_DOWN = 300;
const PEEK_HOLD = 825;
const PEEK_UP = 375;

/** What opens the floating search (MobileNav's) */
export const pullSearchOpens: {
  current: (() => void) | null;
  /** The touch that opened it lifted: the field takes the focus again, in a gesture that lets the
   * keyboard come (a move doesn't) */
  lifted?: () => void;
} = { current: null };

export interface PullSearchOptions {
  /** Whether it's on (a phone, a list): read at each touch */
  enabled: () => boolean;
  /** What the pull draws (ListColumn's `[data-pull-search]`, with its `data-pull-*` parts) */
  indicator: () => HTMLElement | undefined;
  /** Pulled all the way: the search opens (the floating one, above the keyboard) */
  open: () => void;
}

/** Each part and how it's drawn */
type Frame = [HTMLElement, Pose][];
interface Geo {
  field?: HTMLElement;
  dim?: HTMLElement;
  /** How far above its place the field starts (out of sight) */
  above: number;
}

/** The pull on screen now (ListColumn's): the hint's peek plays on it */
let live: { peek: () => boolean; stop: () => void } | null = null;
/** Shows the pull for a moment and eases back (the hint); false: not now */
export const peekPull = () => live?.peek() ?? false;
/** Something opened over the list (a bar's card): a peek still playing goes at once */
export const stopPeek = () => live?.stop();

function frame(g: Geo, travel: number): Frame {
  const p = Math.min(1, travel / ARM);
  const out: Frame = [];
  if (g.field)
    out.push([g.field, { ...REST, ty: -g.above * (1 - p), opacity: travel > 0 ? 1 : 0 }]);
  if (g.dim) out.push([g.dim, { ...REST, opacity: DIM * p }]);
  return out;
}

const put = (f: Frame) => {
  for (const [el, pose] of f) {
    el.style.transform = transformOf(pose);
    el.style.opacity = String(pose.opacity);
  }
};

export function pullSearch(pane: HTMLElement, opts: PullSearchOptions) {
  let startY = 0;
  let startX = 0;
  let startT = 0;
  let id: number | null = null;
  /** done: opened, the rest of this touch is the search's (nothing scrolls under it) */
  let state: 'idle' | 'watch' | 'pull' | 'dead' | 'done' = 'idle';
  let travel = 0;
  let geo: Geo | null = null;
  /** A spring-back or a peek playing: its motions, and the peek's wait to go back up */
  let resting: { plays: Playing[]; timer?: ReturnType<typeof setTimeout> } | null = null;

  /** Where the touch began */
  let from: Element | null = null;

  /**
   * The view is at its top for a touch on `target` (zwPKuwNj: every phone view): nothing between
   * it and the pane is scrolled down (the view's scroller, a board's column), or the view has no
   * scroller (the phone's month fills the screen). A scroller marked `data-pull-above` doesn't
   * open at its top (the time grid opens at the morning): a touch above it, on what doesn't
   * scroll (the day strip, the header), pulls whatever its scroll.
   */
  function atTop(target: Element | null) {
    if (!pane.querySelector(':scope > main')) return false;
    for (let at = target; at && at !== pane; at = at.parentElement)
      if (at.scrollTop > 0) return false;
    const s = pane.querySelector<HTMLElement>(':scope > main [data-glass-scroller]');
    // (`data-pull-above` on the view's scroller itself: glass.ts's VIEW_SCROLLERS picks the time
    // grid's hours)
    return !s || s.scrollTop <= 0 || (s.hasAttribute('data-pull-above') && !s.contains(target));
  }

  /** Its parts, measured once as a pull starts (nothing is measured per frame) */
  function measure(): Geo {
    const ind = opts.indicator();
    const field = ind?.querySelector<HTMLElement>('[data-pull-field]') ?? undefined;
    return {
      field,
      dim: ind?.querySelector<HTMLElement>('[data-pull-dim]') ?? undefined,
      above: field ? field.offsetTop + field.offsetHeight + 12 : 60,
    };
  }

  /** Every inline style it (and its motions) wrote, gone (at rest, CSS has them hidden) */
  const clear = (g: Geo) => {
    for (const [el] of frame(g, 0)) {
      settle(el);
      el.style.removeProperty('transform');
      el.style.removeProperty('opacity');
    }
  };

  /** Plays each part from one travel to another on the runtime; `then` once all have ended */
  function glide(g: Geo, from: number, to: number, duration: number, curve: Curve) {
    const a = frame(g, from);
    const b = frame(g, to);
    return a.map(([el, pose], i) =>
      play(
        el,
        { key: 'pull-search', kind: 'pose', from: pose, to: b[i]![1], duration, delay: 0, curve },
        { name: 'pull-search' },
      ),
    );
  }
  /** Runs `plays` as what's resting; at their end `next`, unless something took over meanwhile */
  function rest(plays: Playing[], next: () => void) {
    const r: NonNullable<typeof resting> = { plays };
    resting = r;
    void Promise.all(plays.map((p) => p.finished)).then((done) => {
      if (resting === r && done.every(Boolean)) next();
    });
    return r;
  }

  /** Back to rest: springing back, the dim lifting */
  const reset = (animate: boolean) => {
    const g = geo;
    const from = travel;
    geo = null;
    travel = 0;
    if (!g) return;
    if (!animate || reducedMotion() || from <= 0) return clear(g);
    put(frame(g, from));
    rest(glide(g, from, 0, MOTION.sheet, CURVES.sheet), () => {
      resting = null;
      clear(g);
    });
  };

  const stopResting = () => {
    if (!resting) return;
    clearTimeout(resting.timer);
    for (const p of resting.plays) p.cancel();
    resting = null;
  };

  /** Pulled all the way: the search opens now (the dropped field springs back up meanwhile) */
  function openNow() {
    tick();
    state = 'done';
    reset(true);
    opts.open();
  }

  const onStart = (e: TouchEvent) => {
    if (e.touches.length !== 1 || !opts.enabled()) return void (state = 'dead');
    const target = e.target as Element | null;
    if (
      !atTop(target) ||
      target?.closest('input, textarea, [contenteditable], [data-no-pull], [data-dragging]') ||
      document.querySelector('[role=dialog][data-state=open]')
    )
      return void (state = 'dead');
    startY = e.touches[0]!.clientY;
    startX = e.touches[0]!.clientX;
    startT = e.timeStamp;
    id = e.touches[0]!.identifier;
    from = target;
    state = 'watch';
  };

  const onMove = (e: TouchEvent) => {
    if (state === 'done') {
      if (e.cancelable) e.preventDefault();
      return;
    }
    if (state === 'idle' || state === 'dead') return;
    const t = [...e.touches].find((x) => x.identifier === id);
    if (!t) return;
    const dy = t.clientY - startY;
    const dx = t.clientX - startX;
    if (state === 'watch') {
      // (Held still first: a row's hold, its drag or its selection, not a pull)
      if (
        e.defaultPrevented ||
        dy < -START ||
        Math.abs(dx) > START + Math.max(0, dy) ||
        document.querySelector('[data-dragging]') ||
        e.timeStamp - startT > HELD_MS
      )
        return void (state = 'dead');
      if (dy < START) return;
      if (!atTop(from)) return void (state = 'dead');
      state = 'pull';
      // A spring-back or a peek still running: the finger takes over
      stopResting();
      geo = measure();
    }
    if (e.cancelable) e.preventDefault();
    travel = Math.min(ARM, Math.max(0, (dy - START) * RESIST));
    if (geo) put(frame(geo, travel));
    if (travel >= ARM) openNow();
  };

  const onEnd = (e: TouchEvent) => {
    if (state === 'done' && e.type === 'touchend') pullSearchOpens.lifted?.();
    if (state === 'pull') reset(true);
    state = 'idle';
    id = null;
    from = null;
  };

  /** The hint: pulled PEEK for a moment, then back (not while a finger is down or it's scrolled) */
  const peek = () => {
    if (state !== 'idle' || resting || reducedMotion() || !opts.enabled()) return false;
    // (Not under a card of the bar, a sheet or the search)
    if (
      !atTop(null) ||
      document.querySelector(
        '[data-testid="nav-bar"][data-card], [role=dialog][data-state=open], [data-fs-float-card]',
      )
    )
      return false;
    const g = measure();
    if (!g.field) return false;
    // Down, held there a moment, back up (each a motion of its own, the wait slowed with them)
    const down = rest(glide(g, 0, PEEK, PEEK_DOWN, CURVES.out), () => {
      // Held where the glide left it: the runtime writes no inline opacity for an opaque end (its
      // rest), and the field's own CSS is transparent, so it vanished for the hold and came back
      // for the way up: two peeks (X6hx668Y round 6).
      put(frame(g, PEEK));
      down.timer = setTimeout(() => {
        if (resting !== down) return;
        rest(glide(g, PEEK, 0, PEEK_UP, CURVES.sheet), () => {
          resting = null;
          clear(g);
        });
      }, slowed(PEEK_HOLD));
    });
    return true;
  };
  /** Only a peek (the finger's spring-back stays) */
  const stop = () => {
    if (state !== 'idle' || !resting) return;
    const g = measure();
    stopResting();
    clear(g);
  };
  const me = { peek, stop };
  live = me;

  pane.addEventListener('touchstart', onStart, { passive: true });
  pane.addEventListener('touchmove', onMove, { passive: false });
  pane.addEventListener('touchend', onEnd, { passive: true });
  pane.addEventListener('touchcancel', onEnd, { passive: true });
  return () => {
    if (live === me) live = null;
    pane.removeEventListener('touchstart', onStart);
    pane.removeEventListener('touchmove', onMove);
    pane.removeEventListener('touchend', onEnd);
    pane.removeEventListener('touchcancel', onEnd);
    stopResting();
    if (state === 'pull') reset(false);
  };
}
