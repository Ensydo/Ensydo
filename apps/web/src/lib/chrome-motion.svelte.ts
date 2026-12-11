/**
 * How the app's chrome moves (the desktop sidebar, the habit panel, the page filter, the filter's
 * reset, the due editor, the move sheet): their layout changes at once;
 * what moved because of it glides by a transform (FLIP), what comes or goes is uncovered or covered
 * by a clip (docs/motion.md).
 */
import { clipFade } from '#lib/clip-fade.js';
import { settle } from '#lib/layout-settle.js';
import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
import { REST, curveOf, type Frame } from '#lib/motion/runtime/plan.js';
import { ownerOf, play, settleOwn as rest, type Playing } from '#lib/motion/runtime/play.js';
import { animateLayout } from '#lib/motion/runtime/self-check.js';

/** What changes in the chrome (`chromeChanging`) */
type ChromeChange = 'sidebar' | 'filter';
/** What measures itself before a change of the chrome (`chromeChanging`) */
// (Not state: nothing renders from it.)
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const measures = new Map<ChromeChange, Set<() => void>>();
/** Measures `fn` before each `what` changes; returns the way to stop */
export function beforeChrome(what: ChromeChange, fn: () => void) {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const set = measures.get(what) ?? new Set<() => void>();
  measures.set(what, set.add(fn));
  return () => void set.delete(fn);
}
/** Until when the sidebar's fold or unfold is under way (`performance.now()` ms) */
let sidebarUntil = 0;
/** `what` is about to change (the sidebar folding): what FLIPs with it measures itself now */
export function chromeChanging(what: ChromeChange) {
  if (what === 'sidebar') sidebarUntil = performance.now() + MOTION.panel;
  for (const fn of measures.get(what) ?? []) fn();
}
/** The sidebar is folding or coming out: what it resizes glides with it */
export const sidebarGliding = () => performance.now() < sidebarUntil;

/** A glide by `translate` to `el`'s place from `dx`, `dy` off it, through the motion runtime */
function glideBy(el: Element, dx: number, dy: number, options: KeyframeAnimationOptions) {
  play(
    el as HTMLElement,
    {
      key: 'chrome-glide',
      kind: 'move',
      from: { ...REST, tx: dx, ty: dy },
      to: REST,
      duration: Number(options.duration ?? MOTION.move),
      delay: Number(options.delay ?? 0),
      curve: curveOf(String(options.easing ?? 'cubic-bezier(0.33, 1, 0.68, 1)')),
    },
    // (By `translate`, onto what holds it there: its own CSS transform stays; was `composite:
    // 'add'` by stackOn, which Chrome plays on the main thread, XCzX6yva.)
    { via: 'translate', onto: true, name: 'chrome-glide' },
  );
}

/**
 * Where `el` is laid out, its own glide taken out: a glide still under way when it changes again
 * goes on from what's drawn (the runtime takes it over), so it's measured from where it's laid out
 */
const glideOf = (el: Element) => ownerOf(el as HTMLElement)?.playing.drawn() ?? REST;

/**
 * FLIP by an anchor: `el` glides sideways from where `anchor` was drawn (`was`, measured before
 * the change) to where it is now.
 */
export function glideX(
  el: HTMLElement,
  anchor: Element,
  was: number,
  options: KeyframeAnimationOptions,
) {
  settle();
  const dx = was - (anchor.getBoundingClientRect().left - glideOf(el).tx);
  if (Math.abs(dx) < 0.5) return;
  glideBy(el, dx, 0, options);
}

/**
 * FLIP of several elements: measures where `els` are now; the returned function, called after the
 * change, glides each that moved from there to its new place. A measurement only holds for the
 * change right after it: it's dropped once the task is over, so a later change nobody measured
 * doesn't glide from stale places.
 */
export function measureGlide(els: Iterable<Element>) {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  let was: Map<Element, DOMRect> | null = new Map(
    [...els].map((e) => [e, e.getBoundingClientRect()]),
  );
  setTimeout(() => (was = null));
  return (options: KeyframeAnimationOptions) => {
    settle();
    for (const [el, r] of was ?? []) {
      if (!el.isConnected) continue;
      const now = el.getBoundingClientRect();
      const g = glideOf(el);
      const [dx, dy] = [r.left - (now.left - g.tx), r.top - (now.top - g.ty)];
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      glideBy(el, dx, dy, options);
    }
    was = null;
  };
}

/**
 * A Svelte transition for chrome that comes or goes beside what makes room for it: it's
 * uncovered by a clip from its edge `from` (and fades in from 40 %), or covered going. Going,
 * it's lifted out of the layout where it was, so what's beside it takes the room at once (and
 * glides, by `measureGlide`). Its `offsetParent` must be the box it's laid out in.
 */
export function uncover(
  node: Element,
  { out = false, from = 'right' }: { out?: boolean; from?: 'right' | 'top' } = {},
) {
  if (reducedMotion())
    return out
      ? motionOut(node, { preset: preset('fade') })
      : motionIn(node, { preset: preset('fade') });
  const el = node as HTMLElement;
  if (out) {
    const r = el.getBoundingClientRect();
    const box = el.offsetParent?.getBoundingClientRect();
    Object.assign(el.style, {
      position: 'absolute',
      margin: '0',
      top: `${r.top - (box?.top ?? 0)}px`,
      left: `${r.left - (box?.left ?? 0)}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
  } else
    // Coming back while it was going (its outro cut short): in the layout again. Left lifted out,
    // the Habits page's details lay over the cards for good.
    Object.assign(el.style, { position: '', margin: '', top: '', left: '', width: '', height: '' });
  // (The clip and the fade as animations of their own: the compositor plays a clip only alone.)
  return clipFade(el, { out, from, faint: 0.4, duration: out ? 200 : MOTION.move });
}

/** What `clipResize` holds on each box while it plays, to end it early */
const resizing = new WeakMap<HTMLElement, () => void>();

/**
 * A surface whose content changed its height (`box`, from `before` to what it is now), with
 * no height animated: the box keeps the taller of the two heights while it plays, and the
 * surface's free edge moves from the old height to the new one (`up`: its top edge, for one
 * anchored at the bottom, whose content sits at the box's bottom meanwhile). At the end the box
 * takes its own height, at the same place.
 *
 * A popover's edge moves by a clip. A sheet (`slide`: anchored at the screen's bottom, `up`)
 * slides down instead by what's covered, its bottom below the screen, and the box, with what's
 * below it, slides back up by as much, so it stays put; the handle comes along with the edge.
 * Only `translate`, which the compositor plays: Chrome plays a clip-path animation on the main
 * thread, so on a phone whose first frame of the new panel took 70 ms the edge stood still,
 * then jumped, while the rest moved on (aZ8gNxiF). A floating sheet (`data-sheet-floating`,
 * inset from the screen's bottom) stays put: slid down, its bottom went below the screen for the
 * length of the move, the gap and round corners under it gone (dqeoTI83). Its frame
 * (`data-sheet-frame`, all it holds) slides instead, the sheet's fill on it meanwhile, cut off at
 * the sheet's own bottom (`data-sheet-clip`); its edges and shadow slide beside it (`skinOnto`).
 *
 * `shadow`: a layer beside the surface that draws its shadow (a clip would cut a shadow of its
 * own): its free edge moves with the clip's.
 */
export function clipResize(
  surface: HTMLElement,
  box: HTMLElement,
  before: number,
  {
    up = false,
    round = '0px',
    slide = false,
    shadow,
    options,
  }: {
    up?: boolean;
    round?: string;
    slide?: boolean;
    shadow?: HTMLElement;
    options: KeyframeAnimationOptions;
  },
) {
  resizing.get(box)?.();
  const after = box.offsetHeight;
  if (Math.abs(after - before) < 0.5) return;
  // A floating sheet keeps its bottom where it rests: its frame slides, not the sheet.
  const frame =
    up && slide && surface.matches('[data-sheet-floating]')
      ? surface.querySelector<HTMLElement>(':scope > [data-sheet-clip] > [data-sheet-frame]')
      : null;
  const mover = frame ?? surface;
  const skin = frame ? skinOnto(surface) : null;
  const hold = Math.max(before, after);
  const covered = (h: number) => hold - h;
  // (Its content at its bottom meanwhile: a column's `justify-content`, a grid's `align-content`.)
  const grid = getComputedStyle(box).display.includes('grid');
  Object.assign(box.style, {
    minHeight: `${hold}px`,
    [grid ? 'alignContent' : 'justifyContent']: up ? (grid ? 'end' : 'flex-end') : '',
  });
  const duration = Number(options.duration ?? MOTION.move);
  const curve = curveOf(String(options.easing ?? 'ease-out'));
  const r = parseFloat(round) || 0;
  const inset = (h: number) =>
    up
      ? { top: covered(h), right: 0, bottom: -64, left: 0, r }
      : { top: 0, right: 0, bottom: covered(h), left: 0, r };
  // Each rests where it ends (`pose`) until `end` puts it back at rest, with the box's own height.
  const pose = (
    el: HTMLElement,
    from: Frame,
    to: Frame,
    key: string,
    via: 'transform' | 'translate',
  ) =>
    play(
      el,
      { key, kind: 'pose', from, to, duration, delay: 0, curve },
      // (The box holds the taller height, its content at its bottom: its top edge, which moves as
      // it takes its own height at the end, isn't what's seen of it. What's in it stays put.)
      { via, name: key, endCheck: el !== box },
    );
  const shift = (el: HTMLElement, by: number) =>
    pose(
      el,
      { ...REST, ty: by * covered(before) },
      { ...REST, ty: by * covered(after) },
      'clip-resize-slide',
      'translate',
    );
  // (The skin's sliding layer along with the frame, what the frame holds staying put.)
  const along = skin ? [skin.edge] : [];
  const moved =
    up && slide ? [mover, ...along, box, ...(below(mover, box) as HTMLElement[])] : [surface];
  const all: Playing[] =
    up && slide
      ? [
          ...[mover, ...along].map((el) => shift(el, 1)),
          ...moved.slice(1 + along.length).map((el) => shift(el, -1)),
        ]
      : [
          pose(
            surface,
            { ...REST, clip: inset(before) },
            { ...REST, clip: inset(after) },
            'clip-resize',
            'transform',
          ),
        ];
  const kept: Animation[] = [];
  if (shadow && !(up && slide))
    kept.push(
      // motion-exception: the shadow's box follows the edge by top/bottom (a clip would cut it, a scale stretch its blur)
      shadow.animate(
        [
          { [up ? 'top' : 'bottom']: `${covered(before)}px` },
          { [up ? 'top' : 'bottom']: `${covered(after)}px` },
        ],
        { ...options, fill: 'forwards' },
      ),
    );
  const end = () => {
    resizing.delete(box);
    Object.assign(box.style, { minHeight: '', justifyContent: '', alignContent: '' });
    moved.forEach((el, i) => rest(el, all[i]!));
    for (const a of kept) a.cancel();
    skin?.undo();
  };
  resizing.set(box, end);
  void all[0]!.finished.then(
    () => resizing.get(box) === end && end(),
    () => {},
  );
}

/**
 * A floating sheet's skin while its frame slides (the sheet, which stays, cuts the frame off at
 * its bottom): its fill, edges and shadow drawn by two layers of its shape under the frame
 * (BottomSheet's `data-sheet-skin`, shown while it's `data-skinned`). The top one slides with the
 * frame (its top edge, corners and shadow where the frame's top is), cut off above the sheet's
 * bottom corners; the other stays, showing only those corners and what's below them. The frame
 * drew them before: the sheet cut its shadow off for the whole slide, and its top edge jumped by
 * the sheet's padding as the slide began and ended (x4sgm7GV). Returns the layer that slides,
 * and what puts it all back.
 */
function skinOnto(surface: HTMLElement) {
  const edge = surface.querySelector<HTMLElement>(':scope > [data-sheet-skin] > *');
  if (!edge) return null;
  // (Its own colours and shadow, read before it hands them over: what its classes make them.)
  const { backgroundColor, borderColor, boxShadow } = getComputedStyle(surface);
  for (const el of [edge, surface.querySelector<HTMLElement>(':scope > [data-sheet-skin-foot]')])
    if (el) Object.assign(el.style, { backgroundColor, borderColor, boxShadow });
  surface.toggleAttribute('data-skinned', true);
  return {
    edge,
    undo: () => {
      // Handed back at once: the sheet's open slide left its edges' colours easing (BottomSheet's
      // apply), and in the same style as its colours its edge would fade in.
      const was = surface.style.transitionProperty;
      surface.style.transitionProperty = 'transform';
      surface.removeAttribute('data-skinned');
      void getComputedStyle(surface).borderTopColor;
      surface.style.transitionProperty = was;
    },
  };
}

/** What's drawn below `box` in `surface` (a footer): it stays put with the box */
function below(surface: Element, box: Element) {
  const found: Element[] = [];
  for (let el: Element | null = box; el && el !== surface; el = el.parentElement)
    for (let s = el.nextElementSibling; s; s = s.nextElementSibling) found.push(s);
  return found;
}

/** The list's sheet (the inset's ::before layer, redesign.css) as drawn: its edges in the window */
export type SheetEdges = { left: number; right: number };
const px = (v: string) => parseFloat(v) || 0;
/** Where `surface`'s sheet is drawn now (a glide under way included) */
export function sheetEdges(surface: HTMLElement): SheetEdges {
  const box = surface.getBoundingClientRect();
  const layer = getComputedStyle(surface, '::before');
  return { left: box.left + px(layer.left), right: box.right - px(layer.right) };
}

/**
 * The sheet under the list (the inset's ::before, redesign.css) whose edges moved at once with
 * the layout (the sidebar folding: its left edge with the sidebar's, its right one held by the
 * panel beside it): both glide from where they were drawn (`was`) to where they are now, in one
 * animation on the sidebar's clock, so the gap to the sidebar and to the panel stays as it is.
 * (Its own `left`/`right` transitions stop meanwhile: the right one eased a `calc(100% - …)` whose
 * 100% was already the new width, so the edge beside the panel jumped in by the fold's width and
 * slid back; and a clip on a layer reaching as far as it was, the way before, lost to the sheet's
 * own rule and drew the edge going the wrong way, b67UPNpV.)
 */
/** The sheet's glide under way (one sheet at a time: the list's) */
let sheetGlide: { surface: HTMLElement; animation: Animation } | null = null;
export function glideSheet(
  surface: HTMLElement,
  was: SheetEdges,
  options: KeyframeAnimationOptions,
) {
  settle();
  // (A glide still under way: `was` is where it had got to)
  sheetGlide?.animation.cancel();
  sheetGlide = null;
  surface.toggleAttribute('data-sheet-glide', true);
  const box = surface.getBoundingClientRect();
  const layer = getComputedStyle(surface, '::before');
  const [left, right] = [px(layer.left), px(layer.right)];
  const from = { left: was.left - box.left, right: box.right - was.right };
  const still = Math.abs(from.left - left) < 0.5 && Math.abs(from.right - right) < 0.5;
  if (still) return void surface.removeAttribute('data-sheet-glide');
  // On the sidebar's own clock: its clip's transition can start a frame after this (the sheet's
  // edge ran a frame, 30 px at full speed, ahead of the sidebar's), and one reversed half-way is
  // shorter than a whole one
  const clip = document
    .querySelector('[data-probe=sidebar] > [data-slot=sidebar-inner]')
    ?.getAnimations()
    .find((t) => t instanceof CSSTransition && t.transitionProperty === 'clip-path');
  const duration = Number(clip?.effect?.getComputedTiming().duration) || options.duration;
  const a = animateLayout(
    surface,
    [
      { left: `${from.left}px`, right: `${from.right}px` },
      { left: `${left}px`, right: `${right}px` },
    ],
    { ...options, duration, pseudoElement: '::before' },
    "the sheet's edges: a clip can't grow it past its box or keep its ring",
  );
  sheetGlide = { surface, animation: a };
  // Held where it was until the clip's transition has its start time, then on it: started on its
  // own, the sheet's edge took its first step a frame before the sidebar's (2-3 px on a board,
  // jBmXHNyu). (The clip's start time comes as it's drawn, its `ready` before the frame's paint.
  // Not one start time set here for both: the stage's slowed timeline isn't performance.now()'s,
  // and the timeline's own time is the last frame's, seconds ago on a page at rest.)
  if (clip) {
    if (clip.startTime === null) a.pause();
    const go = () => {
      if (a.playState === 'idle' || a.playState === 'finished') return;
      if (clip.startTime !== null) a.startTime = clip.startTime;
      else if (a.playState === 'paused') a.play();
    };
    // (The clip cancelled before it began: the sheet goes on its own)
    clip.ready.then(go, go);
  }
  const end = () => {
    if (sheetGlide?.animation !== a) return;
    sheetGlide = null;
    surface.removeAttribute('data-sheet-glide');
  };
  a.finished.then(end, end);
}
