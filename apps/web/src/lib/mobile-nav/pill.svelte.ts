import { EASE, MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { tick as settle, untrack } from 'svelte';
import { animateLayout } from '#lib/motion/runtime/self-check.js';
import { CURVES, REST, type Curve } from '#lib/motion/runtime/plan.js';
import { play, type Playing } from '#lib/motion/runtime/play.js';
import { bezier } from '#lib/composite.js';
import { clipOf, shapeOf, union, type Shape } from '#lib/bar-motion.svelte.js';
import { widthFirst } from './width-first.js';

/** The runtime's curve of a CSS `cubic-bezier(…)` (the cards' easings are given as CSS) */
export function curveOfCss(css: string): Curve {
  const [a, b, c, d] = css.match(/-?[\d.]+/g)!.map(Number) as [number, number, number, number];
  return bezier(a, b, c, d);
}

/** What morphs the surface's layers: the runtime's plays, and the shadow's own animation */
type Clip = Animation | Playing;
const finishedOf = (c: Clip) =>
  'animations' in c
    ? c.finished
    : c.finished.then(
        () => true,
        () => false,
      );

/** A shape for the surface, as `top`/`left`/`right` around the bar and its corners */
export type Box = { top: string; left: string; right: string; borderRadius: string };

/**
 * The phone bar's surface (MobileNav): the pill at rest, the open menu's card, the batch bar while
 * tasks are picked. One element all along, clipped from one shape to the next (`morphClip`), with
 * its edge, its rim and its shadow on the same timing.
 */
export function pillSurface(p: {
  /** A menu is open (its card is the surface's shape) */
  readonly open: boolean;
  /** Tasks are picked: the bar turns into the batch bar */
  readonly picking: boolean;
  /** Tasks got picked with a menu open: it goes at once */
  dismissMenu: () => void;
}) {
  let barEl = $state<HTMLElement>();
  let surfaceEl = $state<HTMLElement>();
  /** The buttons' row: the card's items sit right above it */
  let rowHeight = $state(0);
  let morph: Clip | null = null;
  /** The pill's corners: --pill-radius (the islands set it), at most round */
  const pillRadius = () => {
    const round = (barEl?.offsetHeight ?? 64) / 2;
    const set = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--pill-radius'),
    );
    return Math.min(round, set || round);
  };
  /** The surface at rest: the bar's pill */
  const pill = (): Box => ({
    top: '0px',
    left: '0px',
    right: '0px',
    borderRadius: `${pillRadius()}px`,
  });
  /**
   * The surface goes to `to` from wherever it is (also from midway, when the menu changes or
   * closes while it moves). Its end is set first, so nothing jumps when the animation ends.
   */
  function morphTo(to: Box, duration: number, done?: () => void, easing?: string) {
    morphClip(shapeFrom(to), duration, done, undefined, easing);
  }

  /**
   * The surface's shape around the bar, from what `morphTo` is given (a box the surface had as `top`/`left`/`right`).
   */
  const shapeFrom = (b: Box): Shape => ({
    t: -parseFloat(b.top),
    r: -parseFloat(b.right),
    b: 0,
    l: -parseFloat(b.left),
    radius: parseFloat(b.borderRadius),
  });
  /** The box the surface is laid out in (around the bar), and the shape it goes to */
  let box = $state<Shape>({ t: 0, r: 0, b: 0, l: 0, radius: 0 });
  /** Laid out as its shape (not mid-morph in a box that holds two): its shadow may show */
  let landed = $state(true);
  let goal: Shape | null = null;
  let edgeEl = $state<HTMLElement>();
  /**
   * The bar's shadow: a layer of its own, laid out as the shape itself around
   * the bar and moved with it, so the shadow follows the card as it grows and shrinks. (The
   * surface's box holds both shapes mid-morph, so a shadow on it would show the whole card from
   * the first frame: it had none while moving and came back once landed: the shadow went
   * away, then returned.)
   */
  let shadowEl = $state<HTMLElement>();
  /**
   * The shadow layer's place for a shape: around the bar, as far out as the shape reaches. Sized
   * in the layout but moved by `translate`, like the surface's box: its top-left stays put, so
   * a shape change no tap started isn't a layout shift (8flN8qv7).
   */
  const shadowOf = (s: Shape): Keyframe => ({
    width: `calc(100% + ${s.l + s.r}px)`,
    height: `calc(100% + ${s.t + s.b}px)`,
    translate: `${-s.l}px ${-s.t}px`,
    borderRadius: `${s.radius}px`,
  });
  /** Under the edge: the pill's hairline and its near shadow (`.pill-rim`), clipped along */
  let rimEl = $state<HTMLElement>();
  /**
   * The rim's clip: the shape, half a pixel wider all round (a hairline as thin at the bottom as
   * at the sides: a rim set lower drew gray crescents at the bottom corners, JuftBLOZ)
   */
  const rimOf = (s: Shape, room: Shape) => clipOf(s, room, -0.5);
  let clips: Clip[] = [];
  /** The pill's edge (--pill-border): the edge layer shows it around the surface */
  const edgeW = () =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pill-border')) || 1;
  /**
   * The surface goes to `to` from the shape it shows now (also from midway). It's laid out
   * at once in a box that holds both, and clipped from one shape to the other (with its edge, rim
   * and shadow on the same timing); once there, laid out as `to`. `easing`: a sheet's
   * by default (menus come out of the bar). `widthBy`: its sides are reached by then (a share of
   * the time), and from there it only grows up or down (a card straight out of the bar, `widthFirst`).
   */
  function morphClip(
    to: Shape,
    duration: number,
    done?: () => void,
    start?: Shape,
    easing: string = EASE.sheet,
    widthBy?: number,
  ) {
    const el = surfaceEl;
    const edge = edgeEl;
    if (!el || !edge) return done?.();
    // (Closed while pulled down: from where it's pulled to.)
    pullEnd();
    const w = edgeW();
    const from = start ?? (clips.length ? shapeOf(edge, box) : null) ?? goal ?? to;
    for (const a of clips) a.cancel();
    clips = [];
    morph = null;
    const room = union(from, to);
    box = room;
    landed = false;
    goal = to;
    // Where it ends, set first: nothing jumps when the animations end.
    const instant = reducedMotion() || !duration;
    el.style.clipPath = clipOf(to, room, w);
    edge.style.clipPath = clipOf(to, room);
    if (rimEl) rimEl.style.clipPath = rimOf(to, room);
    if (shadowEl) Object.assign(shadowEl.style, shadowOf(to));
    const settled = () => {
      box = to;
      landed = true;
      el.style.clipPath = clipOf(to, to, w);
      edge.style.clipPath = clipOf(to, to);
      if (rimEl) rimEl.style.clipPath = rimOf(to, to);
    };
    if (instant) {
      settled();
      return done?.();
    }
    const steps = widthBy
      ? widthFirst(from, to, easing, widthBy)
      : [
          { shape: from, offset: 0, easing },
          { shape: to, offset: 1, easing },
        ];
    // (Its easing on each keyframe: with the width reached first, the curve is cut in two there.)
    const timing = { duration, easing: 'linear' };
    const frames = (f: (s: Shape) => Keyframe): Keyframe[] =>
      steps.map((s) => ({ ...f(s.shape), offset: s.offset, easing: s.easing }));
    // The layers' clips as WAAPI animations of their own, started as they are (in one frame, so in
    // step): played by the runtime or pinned to a start time already past, Chrome left the card's
    // items sliding inside them to the main thread as the card closed (kAnimationHasNoVisibleChange,
    // menu-cost.spec).
    const own = (layer: HTMLElement, keyframes: Keyframe[]) =>
      // motion-exception: the bar's layer clips, which the runtime's plays kept the items' slide off the compositor (menu-cost)
      layer.animate(keyframes, timing);
    clips = [
      own(
        edge,
        frames((s) => ({ clipPath: clipOf(s, room) })),
      ),
      own(
        el,
        frames((s) => ({ clipPath: clipOf(s, room, w) })),
      ),
      // (Not where it isn't drawn: the islands hide it. A clip on an element that isn't drawn
      // can't be played by the compositor, so it was ticked on the main thread every frame of
      // each card's open and close, for nothing: deAv4cVW.)
      ...(rimEl && getComputedStyle(rimEl).display !== 'none'
        ? [
            own(
              rimEl,
              frames((s) => ({ clipPath: rimOf(s, room) })),
            ),
          ]
        : []),
      ...(shadowEl
        ? [
            animateLayout(
              shadowEl,
              frames(shadowOf),
              timing,
              'its shadow follows the card: a clip cuts no shadow, a scale stretches its blur',
            ),
          ]
        : []),
    ];
    const run = clips[0]!;
    morph = run;
    void finishedOf(run).then((finished) => {
      // (Cancelled by the next morph or the finger: that one lands it.)
      if (!finished) return;
      if (morph === run) {
        clips = [];
        morph = null;
        settled();
      }
      done?.();
    });
  }

  /** The shape it shows now (also mid-morph) */
  const shapeNow = (): Shape | null =>
    (clips.length && edgeEl ? shapeOf(edgeEl, box) : null) ?? goal;

  /**
   * Shown as `s` at once, in the box it's laid out in now (which must hold it), without laying it
   * out anew: where a card pulled down by the finger starts and where it's let go (`pullStart`,
   * `pullEnd`). A morph after it starts from there.
   */
  function hold(s: Shape) {
    const el = surfaceEl;
    const edge = edgeEl;
    if (!el || !edge) return;
    for (const a of clips) a.cancel();
    clips = [];
    morph = null;
    goal = s;
    landed = false;
    el.style.clipPath = clipOf(s, box, edgeW());
    edge.style.clipPath = clipOf(s, box);
    if (rimEl) rimEl.style.clipPath = rimOf(s, box);
    if (shadowEl) Object.assign(shadowEl.style, shadowOf(s));
  }

  /**
   * The card pulled down by the finger (lib/mobile-nav/menu's swipe) moves on the compositor only
   * (5IJXhLzs): the shape's layers and its shadow go down by a `transform` in `pullEl`, which
   * holds them, and a clip on it (not a layer of its own: there the clip was painted anew on every
   * move, DnhUzBei), laid once as the pull starts, keeps the bar's bottom
   * edge where it is. A clip laid anew on every move was painted on the main thread, a frame
   * apart from the items' slide: the card lagged and moved in steps.
   */
  let pullEl = $state<HTMLElement>();
  let shapeEl = $state<HTMLElement>();
  /** Pulled: the shape it's laid out as, and how far down it's moved */
  let pulled: { s: Shape; y: number; still?: HTMLElement } | null = null;
  /**
   * The pull starts from `s` (the card open): laid out as that, its bottom edge held. `still`
   * (the items' box, inside the surface) is moved back by as much, so it stays where it is.
   */
  function pullStart(s: Shape, still?: HTMLElement) {
    // (Its layers laid out as that shape: Browse is pulled from its tall height while it was half
    // as high, Cf39MnzJ; else the box kept the half's height and cut the card there.)
    box = s;
    hold(s);
    pulled = { s, y: 0, still };
    const el = pullEl;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // Everything above the bar's bottom corners, and the shape's own rounded bottom (half a pixel
    // out, for the rim). The shadow below the bar is cut while pulled: the card's bottom slides
    // under there.
    const far = 4000;
    const r = s.radius + 0.5;
    const left = -s.l - 0.5;
    const right = w + s.r + 0.5;
    const bottom = h + s.b + 0.5;
    el.style.clipPath = `path('M ${-far} ${-far} H ${w + far} V ${bottom - r} H ${right} A ${r} ${r} 0 0 1 ${right - r} ${bottom} H ${left + r} A ${r} ${r} 0 0 1 ${left} ${bottom - r} H ${-far} Z')`;
  }
  /** Pulled down `y` px (each move of the finger): only a transform changes */
  function pullBy(y: number) {
    if (pulled) pulled.y = y;
    const t = y ? `translateY(${y}px)` : '';
    if (shapeEl) shapeEl.style.transform = t;
    if (shadowEl) shadowEl.style.transform = t;
    if (pulled?.still) pulled.still.style.transform = y ? `translateY(${-y}px)` : '';
  }
  /**
   * Let go (or closed by something else meanwhile): drawn by its clip again, where it was pulled
   * to (a morph after it starts from there)
   */
  function pullEnd() {
    const was = pulled;
    if (!was) return;
    // (How far it was pulled, read before `pullBy(0)` writes 0 there: the card was held at its
    // full height for the close, an empty card above its items that jumped down, n16jmtsq.)
    const { y } = was;
    pullBy(0);
    // (Marked for the motion probe while pulled: lib/mobile-nav/menu.)
    was.still?.removeAttribute('data-pulled');
    pulled = null;
    if (pullEl) pullEl.style.clipPath = '';
    hold({ ...was.s, t: was.s.t - y });
  }

  // The pill's shape from the start (and again when the bar's size changes), at once.
  $effect(() => {
    if (!barEl || !edgeEl || !rowHeight) return;
    untrack(() => {
      if (!p.open && !morph) {
        morphClip(shapeFrom(pill()), 0);
      }
    });
  });

  /**
   * What the bar shows: `picking`, taken over only by First below, once it has measured the bar
   * (as the lent buttons were, W53piEAC: a bar measured halfway through the swap jumped to a
   * sliver, w7nAs5jE).
   */
  let batchBar = $state(false);
  let rowEl = $state<HTMLElement>();
  /** The buttons before a switch: a copy fading out over the new ones (never a frame of neither) */
  let barGhost: HTMLElement | null = null;
  let rowIn: Playing | null = null;
  /** What it showed when it last morphed */
  let batchWas = false;
  /** The bar as it was before its buttons changed */
  type BarWas = {
    shape: Shape;
    width: number;
    /** Its top and bottom on the screen (the batch bar's row is lower than the pill's) */
    top: number;
    bottom: number;
    /** The buttons' row: where it was on the screen and its size (untransformed), for its copy */
    row: { left: number; top: number; width: number; height: number };
    copy: HTMLElement;
    opacity: number;
  };
  let first: BarWas | null = null;
  /** The newest `first`: a morph waiting for its tick plays only if no newer one came */
  let lastFirst: BarWas | null = null;
  /**
   * The buttons as they were (`copy`, taken before the swap) fade out on top of `bar`, where
   * they were on the screen (`row`) and as wide (the pill's buttons share its width, `flex-1`:
   * a copy laid out on its own shrank them, fcenNSoN), from how opaque they were (`opacity`);
   * gone once faded. The copy isn't Svelte's: it's only ever this animation's.
   */
  function fadeCopy(copy: HTMLElement, bar: HTMLElement, row: BarWas['row'], opacity: number) {
    for (const el of [copy, ...copy.querySelectorAll('[data-testid],[data-nav-button]')]) {
      el.removeAttribute('data-testid');
      // (The motion probe sees it as the button it fades out for: data-nav-ghost.)
      const button = el.getAttribute('data-nav-button');
      if (button) el.setAttribute('data-nav-ghost', button);
      el.removeAttribute('data-nav-button');
    }
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    const at = bar.getBoundingClientRect();
    Object.assign(copy.style, {
      position: 'absolute',
      top: `${row.top - at.top}px`,
      left: `${row.left - at.left}px`,
      width: `${row.width}px`,
      height: `${row.height}px`,
      margin: '0px',
      pointerEvents: 'none',
    });
    bar.append(copy);
    play(
      copy,
      {
        key: 'bar-ghost',
        kind: 'leave',
        from: { ...REST, opacity },
        to: { ...REST, opacity: 0 },
        duration: MOTION.fade,
        delay: 0,
        curve: CURVES.out,
      },
      { name: 'bar-ghost' },
    ).finished.then((done) => {
      if (!done) return;
      copy.remove();
      if (barGhost === copy) barGhost = null;
    });
    return copy;
  }
  /** Where the row is laid out, by its middle on the screen (a scale it's playing left out) */
  function rowBox(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    return {
      left: r.left + (r.width - width) / 2,
      top: r.top + (r.height - height) / 2,
      width,
      height,
    };
  }
  // First: the bar as it is, before this update swaps its buttons (docs/motion.md, FLIP).
  $effect.pre(() => {
    const next = p.picking;
    untrack(() => {
      if (next === batchBar) return;
      // A menu open as tasks get picked: it goes, the bar turns into the batch bar.
      if (next && p.open) p.dismissMenu();
      if (barEl && edgeEl && rowEl && rowHeight) {
        barGhost?.remove();
        barGhost = null;
        const r = barEl.getBoundingClientRect();
        first = lastFirst = {
          shape: (clips.length ? shapeOf(edgeEl, box) : null) ?? goal ?? shapeFrom(pill()),
          width: barEl.offsetWidth,
          top: r.top,
          bottom: r.bottom,
          row: rowBox(rowEl),
          copy: rowEl.cloneNode(true) as HTMLElement,
          opacity: +getComputedStyle(rowEl).opacity,
        };
      }
      // Now the bar may change.
      batchBar = next;
    });
  });
  // Last, invert, play: the bar is laid out with its new buttons at once (narrower or wider,
  // still in the middle); its surface is clipped from the old shape to the new one, and the old
  // buttons fade out on top as the new ones come in.
  $effect(() => {
    const now = batchBar;
    untrack(() => {
      if (now === batchWas) return;
      batchWas = now;
      const was = first;
      first = null;
      // (Once the bar is laid out with its new buttons.)
      void settle().then(() => playBar(was));
    });
  });
  /** The bar morphs from how it was (`was`) to its new buttons (the batch bar's, or back) */
  function playBar(was: BarWas | null) {
    if (!was || !barEl || !rowEl || was !== lastFirst) return;
    const half = (was.width - barEl.offsetWidth) / 2;
    const r = barEl.getBoundingClientRect();
    const start = {
      ...was.shape,
      l: was.shape.l + half,
      r: was.shape.r + half,
      t: was.shape.t + r.top - was.top,
      b: was.shape.b + was.bottom - r.bottom,
    };
    // (The batch bar's shape is the pill's.)
    const to = shapeFrom(pill());
    morphClip(to, MOTION.morph, undefined, start, EASE.inOut);
    rowIn?.cancel();
    rowIn = null;
    if (reducedMotion()) return;
    barGhost = fadeCopy(was.copy, barEl, was.row, was.opacity);
    rowIn = play(
      rowEl,
      {
        key: 'bar-row',
        kind: 'enter',
        from: { ...REST, opacity: 0, sx: 0.92, sy: 0.92 },
        to: REST,
        duration: MOTION.move,
        delay: 0,
        curve: CURVES.out,
      },
      { name: 'bar-row' },
    );
  }

  return {
    get barEl() {
      return barEl;
    },
    set barEl(el) {
      barEl = el;
    },
    get surfaceEl() {
      return surfaceEl;
    },
    set surfaceEl(el) {
      surfaceEl = el;
    },
    get edgeEl() {
      return edgeEl;
    },
    set edgeEl(el) {
      edgeEl = el;
    },
    get rimEl() {
      return rimEl;
    },
    get shadowEl() {
      return shadowEl;
    },
    set shadowEl(el) {
      shadowEl = el;
      if (el && goal) Object.assign(el.style, shadowOf(goal));
    },
    set rimEl(el) {
      rimEl = el;
    },
    get rowEl() {
      return rowEl;
    },
    get pullEl() {
      return pullEl;
    },
    set pullEl(el) {
      pullEl = el;
    },
    get shapeEl() {
      return shapeEl;
    },
    set shapeEl(el) {
      shapeEl = el;
    },
    set rowEl(el) {
      rowEl = el;
    },
    get rowHeight() {
      return rowHeight;
    },
    set rowHeight(h) {
      rowHeight = h;
    },
    /** The box the surface is laid out in (around the bar) */
    get box() {
      return box;
    },
    get landed() {
      return landed;
    },
    get batchBar() {
      return batchBar;
    },
    pill,
    shapeFrom,
    shapeNow,
    hold,
    pullStart,
    pullBy,
    pullEnd,
    morphTo,
    morphClip,
  };
}

export type PillSurface = ReturnType<typeof pillSurface>;
