/**
 * The runtime's one primitive (docs/decisions/one-motion-runtime.md, points 1 and 2):
 * plays a planned track on an element, and is the only code that calls `.animate()` for it.
 *
 * What it guarantees, so call sites don't have to remember it (each a rule of docs/motion.md that a
 * bug taught):
 * - **One owner per element.** A second play on an element cancels the first and goes on from
 *   where it's drawn (the plan's `interrupt`). An animation of another system on the element is
 *   reported (`two-systems`).
 * - **Only what the compositor plays:** a transform, opacity and a clip inset in px, each its own
 *   animation (a clip with a fade in one animation goes to the main thread), all `replace`.
 * - **The end state under the animation**, written before it starts: the moment it ends changes
 *   nothing on the screen.
 * - **Layers kept** for the element's lifetime where asked (`keep`), so the end changes no layers
 *   (the blank frame of a layer folding back).
 * - **Never a stacking change:** z-index is the caller's layout, never the motion's.
 * - **One clock for a group:** what's played together starts together, and an interruption starts
 *   at once from the frame it happens in (a pending animation holds its first frame for one or two).
 */
import { REST, checkPlan, length, sample, type Frame, type Inset, type Track } from './plan';
import { describe, drawnInScroller, enabled, report } from './self-check';

/** Which animation another system plays: its id, or a Svelte transition's or CSS one's name, or what it moves */
function whose(a: Animation) {
  if (a.id) return a.id;
  const name = a as Animation & { animationName?: string; transitionProperty?: string };
  if (name.animationName) return `css @${name.animationName}`;
  if (name.transitionProperty) return `css transition ${name.transitionProperty}`;
  const frames = (a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? [];
  const props = [...new Set(frames.flatMap((k) => Object.keys(k)))].filter(
    (k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k),
  );
  return `(${props.join(' ')})`;
}

/** The id our animations carry (what `two-systems` tells apart) */
export const ID = 'motion-runtime';

/** What play() needs of an element (an HTMLElement, or a fake in a unit test) */
export interface Target {
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation;
  getAnimations?(): Animation[];
  style: CSSStyleDeclaration | Record<string, string>;
  isConnected?: boolean;
}

export interface Playing {
  /** Resolves when every animation of it has finished; false when it was cancelled */
  finished: Promise<boolean>;
  cancel(): void;
  animations: Animation[];
  /**
   * How far into its track it's drawn now, in the track's ms (the playground's speed taken out):
   * its end once it ended, or when it had nothing to animate (an instant play)
   */
  time(): number;
  /** Where it's drawn now, as its track's frame (`sample(track, time())`) */
  drawn(): Frame;
}

interface Owner {
  playing: Playing;
  track: Track;
  started: number;
  via: 'transform' | 'translate';
  base: { x: number; y: number };
}

const owners = new WeakMap<Target, Owner>();
/** What each play moves (for `letGo` back to its start) */
const plays = new WeakMap<
  Playing,
  { el: Target; track: Track; via: 'transform' | 'translate'; base: { x: number; y: number } }
>();

/**
 * The plays running now (not held under a finger: those move only as it does). What can wait
 * waits for them (`afterPlays`): FexwPUA7.
 */
const running = new Set<Playing>();
/** Who waits for every play to end (`afterPlays`) */
let waiting: (() => void)[] = [];
function nowRunning(p: Playing) {
  if (running.has(p) || !p.animations.length) return;
  running.add(p);
  void p.finished.then(() => {
    running.delete(p);
    if (running.size) return;
    const all = waiting;
    waiting = [];
    for (const w of all) w();
  });
}

/** Whether one of the runtime's motions plays now */
export const anyPlaying = () => running.size > 0;

/**
 * The longest work that can wait is held for motion (ms): past this it runs anyway, as a motion
 * that keeps going (or one that never ends) mustn't keep the app's data from showing. As long as
 * the longest motion: a phone's card opening in place plays ~580 ms (at 300, what a sync brought
 * still came two thirds into it: sync-hold.spec).
 */
export const HOLD_MAX_MS = 600;

/**
 * Resolves once no play of the runtime runs, at the latest after `max` ms, or when `signal`
 * aborts (what was held is wanted now: the user's own edit). At once when nothing plays.
 * For work that can wait (a sync's merge, showing what it brought), never for input: whatever
 * moves now was started by input, and anything after it would take its frames.
 */
export function afterPlays(max = HOLD_MAX_MS, signal?: AbortSignal): Promise<void> {
  if (!running.size || max <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      waiting = waiting.filter((w) => w !== done);
      resolve();
    };
    const timer = setTimeout(done, max);
    signal?.addEventListener('abort', done, { once: true });
    waiting.push(done);
  });
}

/** Who owns an element's motion now (none: it's at rest) */
export const ownerOf = (el: Target) => owners.get(el);

/** Kept layers: an element keeps `will-change` until it's released or leaves the page */
const kept = new WeakSet<Target>();

const set = (el: Target, prop: string, value: string) => {
  startHeld.get(el)?.delete(prop);
  const style = el.style as CSSStyleDeclaration;
  if (typeof style.setProperty === 'function') style.setProperty(prop, value);
  else (style as unknown as Record<string, string>)[prop] = value;
};
const unset = (el: Target, prop: string) => {
  startHeld.get(el)?.delete(prop);
  const style = el.style as CSSStyleDeclaration;
  if (typeof style.removeProperty === 'function') style.removeProperty(prop);
  else delete (style as unknown as Record<string, string>)[prop];
};

/** What `startUnder` holds on an element: each property's value to put back (its token) */
const startHeld = new WeakMap<Target, Map<string, { back: string }>>();

/**
 * Until `animations` run, what's under each of them is its first keyframe, not the end state
 * play() writes under it (or what a copy made for a motion is at rest): then what was there goes
 * back. A frame drawn before the animations are applied then shows where the motion starts, not
 * where it ends (aLvmUDUP: a phone drew a close's first two frames at the close's end, the card cut
 * to its row, the row's copies and light all there, then the close played from the open card).
 * The browser applies new animations a frame or more after the one they're made in when that frame
 * brings new layers: a composited animation is ready once the compositor has started it (or at
 * once, given a start time: a ride taken over), so what was there goes back two frames after
 * `ready`. For motions whose end is far from their start (a close).
 * Only animations shown before they start (fill backwards or both, or no delay); a property
 * written by play() meanwhile (a motion taking over) stays as written. Put back as it ends at the
 * latest.
 */
export function startUnder(animations: Animation[]) {
  for (const a of animations) {
    const effect = a.effect as KeyframeEffect | null;
    const el = effect?.target as HTMLElement | null | undefined;
    if (!effect || !el?.style || typeof effect.getKeyframes !== 'function') continue;
    const timing = effect.getComputedTiming();
    if ((timing.delay ?? 0) > 0 && timing.fill !== 'backwards' && timing.fill !== 'both') continue;
    const first = effect.getKeyframes()[0];
    if (!first || (first.offset ?? 0) > 0) continue;
    const held = startHeld.get(el) ?? new Map<string, { back: string }>();
    startHeld.set(el, held);
    const mine: [string, { back: string }][] = [];
    for (const [k, v] of Object.entries(first)) {
      if (['offset', 'computedOffset', 'easing', 'composite'].includes(k) || v == null) continue;
      const prop = k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      // (Held already, by an earlier hold or another of these animations: what goes back stays,
      // and only this newest hold puts it back)
      const token = { back: held.get(prop)?.back ?? el.style.getPropertyValue(prop) };
      if (el.style.getPropertyValue(prop) !== String(v)) el.style.setProperty(prop, String(v));
      held.set(prop, token);
      mine.push([prop, token]);
    }
    if (!mine.length) continue;
    const back = () => {
      for (const [prop, token] of mine) {
        // (Written by a motion since, or put back already by another hold: stays as it is)
        if (held.get(prop) !== token) continue;
        held.delete(prop);
        if (token.back) el.style.setProperty(prop, token.back);
        else el.style.removeProperty(prop);
      }
    };
    // Running: drawn everywhere within two frames. Cancelled before: what it'd have left goes
    // back at once.
    a.ready.then(
      () => requestAnimationFrame(() => requestAnimationFrame(back)),
      () => back(),
    );
    // At the latest as it ends: ready late (a long frame right after it started, the next card
    // built there, MheUqVbd), its start showed once it was over, a closing card's description
    // whole again until it went.
    a.finished.then(back, () => {});
  }
}

export const transformOf = (f: Frame) =>
  f.tx === 0 && f.ty === 0 && f.sx === 1 && f.sy === 1
    ? 'none'
    : `translate(${px(f.tx)}, ${px(f.ty)})${f.sx !== 1 || f.sy !== 1 ? ` scale(${f.sx}, ${f.sy})` : ''}`;

/**
 * A clip in px, with round corners in px (in % with round, Chrome plays it on the main thread).
 * `held`: corners a hundredth of a px off round, so Chrome always cuts them with a mask layer:
 * a clip the finger moves otherwise switches between a shader and a new, empty mask layer, and
 * a phone shows the surface masked away for a frame (motion.md, "What the finger holds").
 */
export const clipOf = (c: Inset | null, held = false) =>
  c
    ? `inset(${px(c.top)} ${px(c.right)} ${px(c.bottom)} ${px(c.left)}${
        c.r ? ` round ${px(c.r)}${held ? ` / ${px(c.r + 0.01)}` : ''}` : ''
      })`
    : 'inset(0px)';

const px = (n: number) => `${Math.round(n * 1000) / 1000}px`;

/** The corners of a square end of a clip whose other end is round, px (unseen) */
export const SQUARE = 0.01;
/**
 * A clip's two keyframes: when either end has round corners, both do. Chrome hands a clip-path
 * animation to the compositor only when its keyframes are the same shape, and corners of 0 (or
 * none) aren't the same shape as round ones: such a clip plays on the main thread, painting the
 * element again every frame and waiting for it (Chromium 159 `compositeFailed`: the phone card's
 * morph to full screen, corners 12 → 0, drawn 2 frames in 390 ms on a Galaxy S23; s4KzDBsE).
 * The square end gets corners of a hundredth of a px instead.
 */
export function clipKeyframes(a: Inset | null, b: Inset | null, held = false): [string, string] {
  if (!(a?.r || b?.r)) return [clipOf(a, held), clipOf(b, held)];
  const round = (c: Inset | null): Inset => {
    const i = c ?? { top: 0, right: 0, bottom: 0, left: 0, r: 0 };
    return { ...i, r: Math.max(i.r, SQUARE) };
  };
  return [clipOf(round(a), held), clipOf(round(b), held)];
}

export interface PlayOptions {
  /**
   * Keep the element's layer after the motion, for good (until `release`): only where a layer
   * folding back shows (a blank frame on phones: the card's ride). Off by default: a layer per fade
   * for life costs memory on phones (the midway review).
   */
  keep?: boolean;
  /** Start now, on this timeline time (a group, or an interruption), instead of at the first frame */
  startTime?: number | null;
  /** For reports */
  name?: string;
  /** Held by the finger: starts paused at 0, moved with `hold` (see there) */
  held?: boolean;
  /**
   * Where it was drawn on the screen before the change (its top-left, px), for the self-check that
   * its first frame is there: only the caller knows, the layout has changed by the time it plays.
   */
  drawn?: { x: number; y: number };
  /**
   * What moves it: its `transform` (default), or the CSS `translate` (and `scale`) properties, for
   * an element whose own CSS transform must stay (a glide by transform would replace it).
   */
  via?: 'transform' | 'translate';
  /**
   * With `via: 'translate'`: the move is relative to the element's own inline `translate` (a hold
   * someone else wrote), which stays as it is: it glides to that, not to 0. In place of stacking an
   * added animation on it (`composite: 'add'`, which Chrome plays on the main thread).
   */
  onto?: boolean;
  /**
   * false: no end check (`end`) for it, for an element whose box isn't what's seen of it: a box
   * that holds a taller height with its content at its bottom, whose top edge moves at the end
   * unseen (clipResize's sheet). Say why at the call.
   */
  endCheck?: boolean;
}

/** Plays `track` on `el` (at the debug animation speed, its playback rate: lib/animation-speed.ts) */
export function play(el: Target, track: Track, opts: PlayOptions = {}): Playing {
  const name = opts.name ?? track.key;
  const was = owners.get(el);
  if (enabled() && el.isConnected === false)
    report('detached', name, 'a motion on an element that is not on the page');
  const via = opts.via ?? 'transform';
  if (was) {
    // Taking over: what the new motion doesn't move goes on from where the old one has it drawn
    // (a glide that takes over a fade-in keeps fading in from where it was, not from opaque).
    const at = was.playing.time();
    if (was.via !== via) {
      // By the other property: the old one's offset goes with it, so the new one starts from it
      // (a row moved by `transform`, glided by `translate` for the + drag's room meanwhile).
      const d = sample(was.track, at);
      track = {
        ...track,
        from: { ...track.from, tx: track.from.tx + d.tx, ty: track.from.ty + d.ty },
      };
      was.playing.cancel();
      writeEnd(el, REST, was.via);
    } else {
      track = takeOver(track, was.track, at);
      was.playing.cancel();
    }
  } else if (enabled() && el.getAnimations) {
    // (Another system's motion of what the runtime moves: a row's colour flash is no conflict.)
    const foreign = el
      .getAnimations()
      .filter((a) => a.id !== ID && a.playState === 'running' && moves(a, channels(track)));
    if (foreign.length)
      report(
        'two-systems',
        name,
        `${foreign.length} other animation(s) on ${describeTarget(el)}: ${foreign.map(whose).join(', ')}`,
      );
  }

  if (opts.keep === true && !kept.has(el)) {
    kept.add(el);
    set(el, 'will-change', 'transform, opacity');
    // (Let go of while a sheet covers it: layout.css `html[data-sheets] … [data-kept-layer]`.)
    const ds = (el as unknown as { dataset?: DOMStringMap }).dataset;
    if (ds) ds.keptLayer = '';
  }

  if (enabled()) checkTrack(track, name);

  const base = via === 'translate' && opts.onto ? ownTranslate(el) : { x: 0, y: 0 };
  // The end state under the animation: what it leaves is what's there already.
  // (Its clip as the animation ends: the same shape, so the handover changes no mask.)
  writeEnd(el, track.to, via, base, clipKeyframes(track.from.clip, track.to.clip)[1]);

  const animations: Animation[] = [];
  const timing = (duration: number, delay: number, easing: string): KeyframeAnimationOptions => ({
    // (Not slowed here: the debug animation speed is every animation's playback rate already,
    // lib/animation-speed.ts; stretched as well, a ride took 400 times as long at 0.05.)
    duration,
    delay,
    easing,
    composite: 'replace',
    fill: 'backwards',
    id: ID,
    // (Which motion it is, for a spec watching `animate()` calls: the browser ignores it.)
    ...({ motion: name } as object),
  });
  const instant = track.duration <= 0 && (!track.fade || track.fade.duration <= 0);
  // Only what changes: a keyframe pair the same both ways (a slide from where it already is, as
  // px rounds) shows nothing, and Chrome plays such an animation on the main thread
  // (kAnimationHasNoVisibleChange, menu-cost.spec).
  const same = (k: Keyframe[]) =>
    JSON.stringify(k[0]) === JSON.stringify(k[k.length - 1]) && k.length === 2;
  const add = (k: Keyframe[], t: KeyframeAnimationOptions) => {
    if (!same(k)) animations.push(el.animate(k, t));
  };
  if (!instant) {
    const { from, to } = track;
    if (transformOf(from) !== transformOf(to)) {
      const t = timing(track.duration, track.delay, track.curve.css);
      if (via === 'transform')
        add([{ transform: transformOf(from) }, { transform: transformOf(to) }], t);
      else {
        if (from.tx !== to.tx || from.ty !== to.ty)
          add([{ translate: translateOf(from, base) }, { translate: translateOf(to, base) }], t);
        if (from.sx !== to.sx || from.sy !== to.sy)
          add([{ scale: scaleOf(from) }, { scale: scaleOf(to) }], t);
      }
    }
    if (track.opacityStops)
      animations.push(
        el.animate(
          [
            { opacity: String(from.opacity), offset: 0 },
            ...track.opacityStops.map(([offset, o]) => ({ opacity: String(o), offset })),
            { opacity: String(to.opacity), offset: 1 },
          ],
          timing(track.duration, track.delay, track.curve.css),
        ),
      );
    else if (from.opacity !== to.opacity) {
      const f = track.fade ?? { duration: track.duration, delay: track.delay, curve: track.curve };
      add(
        [{ opacity: String(from.opacity) }, { opacity: String(to.opacity) }],
        timing(f.duration, f.delay, f.curve.css),
      );
    }
    if (from.clip || to.clip) {
      const c = track.cut ?? { duration: track.duration, delay: track.delay, curve: track.curve };
      const [a, b] = clipKeyframes(from.clip, to.clip, opts.held);
      animations.push(
        el.animate([{ clipPath: a }, { clipPath: b }], timing(c.duration, c.delay, c.curve.css)),
      );
    }
  }
  if (opts.held) for (const a of animations) a.pause();
  else if (opts.startTime != null) for (const a of animations) a.startTime = opts.startTime;

  let cancelled = false;
  const total = length({ tracks: [track] });
  const played = track;
  const playing: Playing = {
    time() {
      // (All of a play's animations start together: the first one's time is the track's.)
      const a = animations[0];
      if (!a || a.currentTime == null) return total;
      // (Its own time is the track's ms, whatever the playback rate.)
      return Math.min(total, Number(a.currentTime));
    },
    drawn: () => sample(played, playing.time()),
    animations,
    finished: Promise.all(animations.map((a) => a.finished)).then(
      () => !cancelled,
      () => false,
    ),
    cancel() {
      if (cancelled) return;
      cancelled = true;
      for (const a of animations) a.cancel();
      if (owners.get(el)?.playing === playing) owners.delete(el);
    },
  };
  owners.set(el, { playing, track, started: Number(opts.startTime ?? now()), via, base });
  plays.set(playing, { el, track, via, base });
  if (!opts.held) nowRunning(playing);
  void playing.finished.then((done) => {
    if (done && owners.get(el)?.playing === playing) owners.delete(el);
  });
  if (enabled()) checkPlaying(el, playing, name, opts);
  return playing;
}

/** What changed on it between two frames: classes and inline style (for a report) */
function changed(a: Seen, b: Seen) {
  const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
  const [ca, cb] = [words(a.cls), words(b.cls)];
  const cls = [
    ...[...cb].filter((c) => !ca.has(c)).map((c) => `+${c}`),
    ...[...ca].filter((c) => !cb.has(c)).map((c) => `-${c}`),
  ];
  const css = a.css === b.css ? '' : `; style "${a.css}" → "${b.css}"`;
  return `${cls.length ? `; class ${cls.join(' ')}` : ''}${css}`;
}

/** What `checkPlaying` reads of a real element */
/** `x`, `y`: on the screen; `sx`, `sy`: in its scroller's content (a scroll moves only the first) */
type Seen = {
  /** Where it's seen relative to its parent's box (what moves with its parent isn't its own) */
  px: number;
  py: number;
  /** (For the report: the box's top and the clip's cut there, its classes and inline style) */
  boxY: number;
  cls: string;
  css: string;
  cutX: number;
  cutY: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  opacity: number;
  z: string;
  shown: boolean;
};
/**
 * The top and left of a clip-path `inset(…)` in px (what's cut off there), from its computed
 * value; 0, 0 for none or another shape
 */
export function insetOf(clipPath: string): { top: number; left: number } {
  const m = /^inset\(([^)]*?)(?:\s+round\b[^)]*)?\)$/.exec(clipPath.trim());
  if (!m) return { top: 0, left: 0 };
  const v = m[1]!
    .trim()
    .split(/\s+/)
    .map((x) => (x.endsWith('px') ? parseFloat(x) : NaN));
  const [top = 0, right = top, , left = right] = v;
  return { top: Number.isFinite(top) ? top : 0, left: Number.isFinite(left) ? left : 0 };
}

const seenOf = (el: Target): Seen | null => {
  const h = el as unknown as HTMLElement;
  if (typeof h.getBoundingClientRect !== 'function' || !el.isConnected) return null;
  const r = h.getBoundingClientRect();
  const c = drawnInScroller(h);
  // What's seen of it: a clipped element's shape, not its box (the phone bar's surface is laid
  // out anew around its shape as its clip ends: the box moves, the shape stays).
  const cut = insetOf(getComputedStyle(h).clipPath || '');
  const pr = h.parentElement?.getBoundingClientRect();
  return {
    px: r.left + cut.left - (pr?.left ?? 0),
    py: r.top + cut.top - (pr?.top ?? 0),
    boxY: r.top,
    cls: h.className && typeof h.className === 'string' ? h.className : '',
    css: h.style?.cssText ?? '',
    cutX: cut.left,
    cutY: cut.top,
    x: r.left + cut.left,
    y: r.top + cut.top,
    sx: c.x + cut.left,
    sy: c.y + cut.top,
    // (Seen at all: laid out, not hidden or transparent, itself or an ancestor.)
    shown:
      r.width > 0 &&
      r.height > 0 &&
      (typeof h.checkVisibility !== 'function' ||
        h.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
    opacity: Number(getComputedStyle(h).opacity),
    z: h.style.zIndex,
  };
};
const offBy = (a: Seen, b: { x: number; y: number }) =>
  `${Math.round((b.x - a.x) * 10) / 10},${Math.round((b.y - a.y) * 10) / 10}`;

/** The plan's own rules, for every play */
function checkTrack(track: Track, name: string) {
  for (const v of checkPlan({ tracks: [track] })) report('plan', name, `${v.rule}: ${v.detail}`);
}

/**
 * How far the motions of an element's ancestors still have to move it. A part of an opening card
 * goes against the box it's in: with its own way alone, the last frame of a busy machine, some ms
 * before the end, read as 29 px off where the two together went on to (xDzlhfj8).
 */
export function leftAbove(el: Target) {
  const left = { x: 0, y: 0 };
  for (let p = (el as unknown as HTMLElement).parentElement; p; p = p.parentElement) {
    const playing = ownerOf(p as unknown as Target)?.playing;
    const track = playing && plays.get(playing)?.track;
    if (!track) continue;
    const a = sample(track, playing.time());
    const b = sample(track, length({ tracks: [track] }));
    left.x += b.tx - a.tx;
    left.y += b.ty - a.ty;
  }
  return left;
}

/** What moves an element's ancestors as it starts (a row's motion inside a moving block) */
function movingAbove(el: Target) {
  const found: string[] = [];
  for (let p = (el as unknown as HTMLElement).parentElement; p; p = p.parentElement)
    for (const a of p.getAnimations())
      if (a.playState === 'running' && moves(a, ['transform']))
        found.push(`${describe(p)} ${a.id || whose(a)}`);
  return found.length ? `; moving above it: ${found.slice(0, 3).join(', ')}` : '';
}

/**
 * A pointer is down (dev and test builds, once a check runs): what moves meanwhile may be the
 * finger's (a drag right after a press's motion), not the motion's
 */
let pressed = false;
let pressWatched = false;
// (From the start: the press that sets the first motion going is the one to know of.)
queueMicrotask(() => {
  if (enabled()) watchPress();
});
function watchPress() {
  if (pressWatched || typeof addEventListener !== 'function') return;
  pressWatched = true;
  addEventListener('pointerdown', () => (pressed = true), { capture: true });
  for (const t of ['pointerup', 'pointercancel'])
    addEventListener(t, () => (pressed = false), { capture: true });
}

/** Plays whose first frame is measured at the end of this task, all in one layout */
let firstFrames: (() => void)[] | null = null;

/**
 * The self-checks around a play on the page (dev and test builds):
 * - `start`: its first frame is where the caller says it was drawn (`drawn`), so nothing jumps
 *   as it starts;
 * - `stacking`: no z-index written on it while it plays (a stacking change mid-motion repaints
 *   its layer; one set as it starts and taken off as it ends is the caller's layout);
 * - `end`: a frame after it ends it's still where it ended (nothing snapped it elsewhere as its
 *   motion ended: a cleanup, a class, a layout change that waited for the end).
 */
function checkPlaying(el: Target, playing: Playing, name: string, opts: PlayOptions) {
  if (typeof (el as unknown as HTMLElement).getBoundingClientRect !== 'function') return;
  let first: Seen | null = null;
  // (Where it is as it's played, to tell a scroll in the same task from a jump.)
  const at = opts.drawn ? seenOf(el) : null;
  (firstFrames ??= []).push(() => {
    // (Taken over in the same task, it never drew a frame: the one that took over is checked.)
    if (ownerOf(el)?.playing !== playing) return;
    first = seenOf(el);
    const d = opts.drawn;
    if (first?.shown && d && at && (Math.abs(first.x - d.x) > 1 || Math.abs(first.y - d.y) > 1))
      report(
        'start',
        name,
        `first frame ${offBy(first, d)} px from where it was drawn (scrolled ${offBy({ ...first, x: first.x - first.sx, y: first.y - first.sy }, { x: at.x - at.sx, y: at.y - at.sy })} since play()${movingAbove(el)})`,
      );
  });
  if (firstFrames.length === 1)
    queueMicrotask(() => {
      const all = firstFrames ?? [];
      firstFrames = null;
      for (const f of all) f();
    });
  // Its last painted frame while it plays (one read a frame, dev and test builds): what the first
  // frame after its end is compared with. (Not as its end is reported: whoever waits for it may
  // write its rest state and lay it out anew in the same task, never painted between.)
  type Painted = { seen: Seen; t: number; above: { x: number; y: number } };
  let last: Painted | null = null;
  let before: Painted | null = null;
  const watch = () => {
    if (ownerOf(el)?.playing !== playing) return;
    const seen = seenOf(el);
    if (seen) [before, last] = [last, { seen, t: playing.time(), above: leftAbove(el) }];
    requestAnimationFrame(watch);
  };
  if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(watch);
  void playing.finished.then((done) => {
    if (!done || !first) return;
    const z = (el.style as Record<string, string>).zIndex ?? '';
    if (z !== first.z)
      report('stacking', name, `z-index ${first.z || 'auto'} → ${z || 'auto'} while it played`);
    if (typeof requestAnimationFrame === 'undefined') return;
    watchPress();
    const held = pressed;
    const track = plays.get(playing)?.track;
    requestAnimationFrame(() => {
      // (Under a finger: it may be what moves it now.)
      if (ownerOf(el) || held || pressed || !last || !track || opts.endCheck === false) return;
      const later = seenOf(el);
      // (Hidden or removed since: gone, not moved.)
      if (!later?.shown || !last.seen.shown) return;
      // Moved by something else as well, frame after frame (+ following the new task's card as
      // the keyboard comes): that goes on, it's no snap at the end.
      if (before) {
        const p = sample(track, before.t);
        const q = sample(track, last.t);
        const drift =
          Math.abs(last.seen.y - before.seen.y - (q.ty - p.ty)) +
          Math.abs(last.seen.x - before.seen.x - (q.tx - p.tx));
        if (drift > 1) return;
      }
      // Where its last frame said it would be at the end: what's left of its move then.
      const a = sample(track, last.t);
      const b = sample(track, length({ tracks: [track] }));
      const cut = (f: Frame) => ({ x: f.clip?.left ?? 0, y: f.clip?.top ?? 0 });
      const dx = b.tx - a.tx + (cut(b).x - cut(a).x);
      const dy = b.ty - a.ty + (cut(b).y - cut(a).y);
      const { above } = last;
      const ex = last.seen.sx + dx + above.x;
      const ey = last.seen.sy + dy + above.y;
      const eo = last.seen.opacity + (b.opacity - a.opacity);
      // Only what it moves itself (a row's own dimming is its CSS's), and only a move that shows
      // both on the screen and in its scroller's content (the list scrolling it isn't a jump, nor
      // its scroller scrolling under something that stays where it is on the screen).
      const own = channels(track);
      // (Up to 3 px reads as no jump: a popover placed anew by a px or two once it's whole.)
      const off = (u: number, v: number) => Math.abs(u - v) > 3;
      // (Nor an edge another animation is uncovering meanwhile, its clip not this motion's: + let
      // go mid-glide, its outline widens to the card's edges, up to 8 px in one late frame,
      // xDzlhfj8. Along the other axis it's checked as ever.)
      const uncovering =
        !own.includes('clip') &&
        !!el.getAnimations?.().some((a) => a.playState === 'running' && moves(a, ['clip']));
      const byClip = (a: number, b: number) => uncovering && a !== b;
      const [skipX, skipY] = [
        byClip(last.seen.cutX, later.cutX),
        byClip(last.seen.cutY, later.cutY),
      ];
      const offX = (u: number, v: number) => !skipX && off(u, v);
      const offY = (u: number, v: number) => !skipY && off(u, v);
      // (Nor what its parent did: the phone's bar placed anew carries its + along.)
      // (And only what shows: it moved from its last frame to the next. Its track's clock a little
      // behind what was drawn, a card at rest after its glide read as one short of its end,
      // habit-drag's 9–17 px with no frame off.)
      const moved =
        (own.includes('transform') || own.includes('clip')) &&
        (offX(later.sx, last.seen.sx) || offY(later.sy, last.seen.sy)) &&
        (offX(later.sx, ex) || offY(later.sy, ey)) &&
        (offX(later.x, last.seen.x + dx + above.x) || offY(later.y, last.seen.y + dy + above.y)) &&
        (offX(later.px, last.seen.px + dx) || offY(later.py, last.seen.py + dy));
      const faded = own.includes('opacity') && Math.abs(later.opacity - eo) > 0.05;
      if (moved || faded)
        report(
          'end',
          name,
          `the frame after it ended: ${moved ? `${offBy({ ...later, x: ex, y: ey }, { x: later.sx, y: later.sy })} px from where it ended (box top ${Math.round(last.seen.boxY)} → ${Math.round(later.boxY)}, cut ${Math.round(last.seen.cutY)} → ${Math.round(later.cutY)}${changed(last.seen, later)})` : ''}${moved && faded ? ', ' : ''}${faded ? `opacity ${eo.toFixed(2)} → ${later.opacity}` : ''}`,
        );
    });
  });
}

/** The style properties the runtime wrote on each element (it never clears one it didn't write) */
const wrote = new WeakMap<Target, Set<string>>();

const CHANNELS = {
  transform: ['transform', 'translate', 'scale', 'rotate'],
  opacity: ['opacity'],
  clip: ['clipPath', 'clip-path'],
} as const;
type Channel = keyof typeof CHANNELS;

/** What a track changes (a move leaves opacity alone: a row's own opacity transition is no conflict) */
function channels(track: Track): Channel[] {
  const { from, to } = track;
  const out: Channel[] = [];
  if (transformOf(from) !== transformOf(to)) out.push('transform');
  if (from.opacity !== to.opacity || track.opacityStops) out.push('opacity');
  if (from.clip || to.clip) out.push('clip');
  return out;
}

/** Whether another system's animation changes one of `chs` on the element */
function moves(a: Animation, chs: Channel[]) {
  const e = a.effect as KeyframeEffect | null;
  if (!e?.getKeyframes) return true;
  const props = chs.flatMap((c) => CHANNELS[c] as readonly string[]);
  return e.getKeyframes().some((k) => props.some((p) => p in k));
}

/**
 * `track` taking over from `old` drawn `t` ms in: a channel `track` leaves alone (the same at its
 * start and end) starts where `old` has it, and ends where `track` does
 */
export function takeOver(track: Track, old: Track, t: number): Track {
  const now = sample(old, t);
  const from = { ...track.from };
  if (track.from.opacity === track.to.opacity && now.opacity !== track.to.opacity)
    from.opacity = now.opacity;
  if (!track.from.clip && !track.to.clip && now.clip) from.clip = now.clip;
  // (A fade or a cover taking over a glide: it glides on to where the new motion ends, not snap.)
  const still = transformOf(track.from) === transformOf(track.to);
  if (still && transformOf(now) !== transformOf(track.to))
    Object.assign(from, { tx: now.tx, ty: now.ty, sx: now.sx, sy: now.sy });
  return from.opacity === track.from.opacity &&
    from.clip === track.from.clip &&
    transformOf(from) === transformOf(track.from)
    ? track
    : { ...track, from };
}

/**
 * Stops what moves `el` where it's drawn now, and leaves it drawn there (its frame written as its
 * own style): what a finger grabs, or a motion that goes on from here by other means. The frame
 * it's drawn at, or null when nothing moved it.
 */
export function stop(el: Target): Frame | null {
  const o = owners.get(el);
  if (!o) return null;
  const frame = o.playing.drawn();
  o.playing.cancel();
  writeEnd(el, frame, o.via, o.base);
  return frame;
}

/** The `translate` and `scale` properties of a frame (`via: 'translate'`), offset by `base` */
export const translateOf = (f: Frame, base = { x: 0, y: 0 }) =>
  f.tx + base.x === 0 && f.ty + base.y === 0 ? 'none' : `${px(f.tx + base.x)} ${px(f.ty + base.y)}`;
export const scaleOf = (f: Frame) => (f.sx === 1 && f.sy === 1 ? 'none' : `${f.sx} ${f.sy}`);

/** An element's own inline `translate` in px (a hold), when the runtime didn't write it */
function ownTranslate(el: Target): { x: number; y: number } {
  if (wrote.get(el)?.has('translate')) return { x: 0, y: 0 };
  const v = String((el.style as Record<string, string>).translate ?? '').trim();
  if (!v || v === 'none') return { x: 0, y: 0 };
  const [x = 0, y = 0] = v.split(/\s+/).map((n) => parseFloat(n) || 0);
  return { x, y };
}

/** Writes `to` as the element's own style (a leave's end), or clears what a motion left (rest) */
function writeEnd(
  el: Target,
  to: Frame,
  via: 'transform' | 'translate' = 'transform',
  base = { x: 0, y: 0 },
  /** The clip as written (`clipKeyframes`' end), when it isn't `clipOf(to.clip)` */
  clip?: string,
) {
  const mine = wrote.get(el) ?? new Set<string>();
  wrote.set(el, mine);
  const put = (prop: string, value: string | null) => {
    if (value !== null) {
      set(el, prop, value);
      mine.add(prop);
    } else if (mine.delete(prop)) unset(el, prop);
  };
  put('opacity', to.opacity !== REST.opacity ? String(to.opacity) : null);
  put('clip-path', to.clip ? (clip ?? clipOf(to.clip)) : null);
  if (via === 'transform') {
    const t = transformOf(to);
    put('transform', t !== 'none' ? t : null);
    return;
  }
  // (On its own hold: what's there already is its end, left as its writer has it.)
  const onBase = base.x !== 0 || base.y !== 0;
  if (!onBase || to.tx !== 0 || to.ty !== 0) {
    const t = translateOf(to, base);
    put('translate', t !== 'none' ? t : null);
  }
  const sc = scaleOf(to);
  put('scale', sc !== 'none' ? sc : null);
}

/**
 * Moves a held motion to `progress` (0–1 of its track) under the finger. A time is set only when
 * it changes: setting a clip's or colour's `currentTime` makes Chrome paint it again even to the
 * time it has, so a still finger would repaint on every frame.
 */
export function hold(p: Playing, progress: number) {
  const k = Math.min(1, Math.max(0, progress));
  const what = plays.get(p);
  // One time for all of its animations (a fade or a clip on a timing of its own stays in step:
  // drawn as `sample(track, k × its length)`), in the animations' own ms.
  const total = what ? length({ tracks: [what.track] }) : 0;
  for (const a of p.animations) {
    const end = what ? total : Number(a.effect?.getComputedTiming().endTime ?? 0);
    const t = Math.round(k * end * 100) / 100;
    if (a.currentTime !== t) a.currentTime = t;
  }
}

/**
 * Lets go of a held motion: it plays on to its end (`forward`) or back to its start, from where
 * the finger left it.
 */
export function letGo(p: Playing, forward: boolean) {
  const what = plays.get(p);
  // Going back: what it lands on is its start, so that's what goes under the animation.
  if (!forward && what) writeEnd(what.el, what.track.from, what.via, what.base);
  for (const a of p.animations) {
    if (!forward) a.playbackRate = -Math.abs(a.playbackRate || 1);
    a.play();
  }
  nowRunning(p);
}

/**
 * Back at rest now: what plays on it is cancelled and what the runtime wrote on it (a leave's end
 * held under its animation) is cleared. For a motion stopped on purpose, not taken over.
 */
export function settle(el: Target) {
  owners.get(el)?.playing.cancel();
  writeEnd(el, REST, 'transform');
  writeEnd(el, REST, 'translate');
}

/**
 * Back at rest, if what's on it is still `p` or nothing is (`p` ended: its end is written under):
 * the end of a motion that something else may have taken over meanwhile. (The owner is let go of
 * as `p` finishes, before what waits on `p.finished` runs: an owner check alone never settles.)
 */
export function settleOwn(el: Target, p: Playing) {
  const o = owners.get(el);
  if (!o || o.playing === p) settle(el);
}

/** Lets an element's kept layer go (it's about to be hidden for long, or a sheet covers it) */
export function release(el: Target) {
  if (!kept.has(el)) return;
  kept.delete(el);
  unset(el, 'will-change');
  const ds = (el as unknown as { dataset?: DOMStringMap }).dataset;
  if (ds) delete ds.keptLayer;
}

const now = () =>
  Number(globalThis.document?.timeline?.currentTime ?? globalThis.performance?.now() ?? 0);

/** The timeline's time now, for a group's `startTime` */
export const timelineNow = now;

const describeTarget = (el: Target) =>
  typeof Element !== 'undefined' && el instanceof Element ? describe(el) : 'element';
