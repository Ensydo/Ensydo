/**
 * The motion runtime's planner (docs/decisions/one-motion-runtime.md): pure functions
 * from where things were and where they are now to what each one plays. No DOM here, so every rule
 * a browser replay used to catch (no jump, no edge turning back, ends on the layout, continuous
 * when interrupted) is a unit test of these functions.
 *
 * A track only ever holds what the compositor plays: a translate, a uniform-free scale, opacity and
 * a clip inset in px. What the layout is (height, margins) is never animated: the layout is final
 * when the plan is made, and every track ends at rest (no transform, opacity 1, no clip) unless the
 * element leaves.
 */

/** A box on the screen, in CSS px */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A clip-path inset, in px from each edge, with round corners of `r` px */
export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
  r: number;
}

/**
 * A clip that covers all of a box `h` px tall from below, all but half a px: Chrome plays a clip
 * animation on the main thread when one of its ends is an empty shape (Chromium 159
 * `compositeFailed`, EgLKdD4K). Only for an end at opacity 0, where the half px isn't seen.
 */
export const shut = (h: number) => Math.max(0, h - 0.5);

/** What a track sets at one moment. At rest: tx = ty = 0, sx = sy = 1, opacity 1, no clip. */
export interface Frame {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  opacity: number;
  clip: Inset | null;
}

/** A CSS cubic-bezier easing: progress at `x` (0–1) and its slope there */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) =>
    3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  const slope = (a: number, b: number, t: number) =>
    3 * (1 - t) * (1 - t) * a + 6 * (1 - t) * t * (b - a) + 3 * t * t * (1 - b);
  /** The curve's own t where it's at `x` (x grows with t: x1, x2 are within 0–1) */
  const solve = (x: number) => {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 40; i++) {
      const t = (lo + hi) / 2;
      if (at(x1, x2, t) < x) lo = t;
      else hi = t;
    }
    return (lo + hi) / 2;
  };
  return {
    css: `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`,
    y: (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : at(y1, y2, solve(x))),
    slope: (x: number) => {
      const t = solve(Math.min(1, Math.max(0, x)));
      const dx = slope(x1, x2, t);
      return dx > 1e-6 ? slope(y1, y2, t) / dx : y1 / Math.max(x1, 1e-6);
    },
  };
}

export type Curve = ReturnType<typeof bezier>;

/**
 * A CSS easing as a runtime curve: `cubic-bezier()`, the app's `--ease-*` values, or `linear()` with
 * evenly spaced points (the Android IME's, the + button's spring); played as the string it is.
 */
export function curveOf(css: string): Curve {
  const b = /^cubic-bezier\(([^)]*)\)$/.exec(css.trim());
  if (b) {
    const [x1, y1, x2, y2] = b[1]!.split(',').map(Number) as [number, number, number, number];
    return bezier(x1, y1, x2, y2);
  }
  const l = /^linear\(([^)]*)\)$/.exec(css.trim());
  const ys = l ? l[1]!.split(',').map((p) => parseFloat(p)) : [];
  if (ys.length < 2) return CURVES_FALLBACK;
  const y = (x: number) => {
    if (x <= 0) return ys[0]!;
    if (x >= 1) return ys[ys.length - 1]!;
    const at = x * (ys.length - 1);
    const i = Math.floor(at);
    return ys[i]! + (ys[i + 1]! - ys[i]!) * (at - i);
  };
  return { css, y, slope: (x: number) => (y(x + 1e-3) - y(x - 1e-3)) / 2e-3 } as Curve;
}

/** `ease-out`'s curve, for an easing `curveOf` can't read */
const CURVES_FALLBACK = bezier(0, 0, 0.58, 1);

export const CURVES = {
  out: bezier(0.33, 1, 0.68, 1),
  inOut: bezier(0.65, 0, 0.35, 1),
  sheet: bezier(0.32, 0.72, 0, 1),
  in: bezier(0.4, 0, 1, 1),
  linear: bezier(0, 0, 1, 1),
  /** CSS's `ease`: what tw-animate-css played the UI kit's menus, dialogs and sheets on */
  ease: bezier(0.25, 0.1, 0.25, 1),
} as const;

/**
 * - `move`, `enter`: end at rest, where the layout has it.
 * - `leave`: removed when it ends (its last frame is never seen at rest).
 * - `pose`: stays drawn at `to` when it ends (written under it): the card's morph, the ride
 *   opening onto a card that isn't its rest, a card moved to a place of its own.
 */
export type Kind = 'move' | 'enter' | 'leave' | 'pose';

export interface Track {
  key: string;
  kind: Kind;
  from: Frame;
  to: Frame;
  /** ms */
  duration: number;
  /** ms after the plan starts */
  delay: number;
  curve: Curve;
  /**
   * Set off away from rest (interrupted while it moved the other way): it may turn once, smoothly,
   * as it keeps its speed (no kink); or as many times as its curve does itself (a spring that
   * passes its place and comes back: `turnsOf(curve)`). Nothing else ever turns back.
   */
  turns?: boolean | number;
  /** Opacity on a curve of its own (a fade with a clip is two animations, motion.md) */
  fade?: { curve: Curve; duration: number; delay: number };
  /** The clip on a curve of its own (a title's cut eases out while it moves in and out) */
  cut?: { curve: Curve; duration: number; delay: number };
  /**
   * Opacity stops between `from` and `to`, at points of the track's own (eased) progress: e.g.
   * `[[0.45, 0]]` gone by 45 % of the way. Not with `fade`.
   */
  opacityStops?: [offset: number, opacity: number][];
}

export interface Plan {
  tracks: Track[];
}

export const REST: Frame = Object.freeze({ tx: 0, ty: 0, sx: 1, sy: 1, opacity: 1, clip: null });

export const atRest = (f: Frame) =>
  f.tx === 0 && f.ty === 0 && f.sx === 1 && f.sy === 1 && f.opacity === 1 && f.clip === null;

export interface LayoutOptions {
  /** ms for what moves */
  duration: number;
  curve?: Curve;
  /** The screen (or the scroller's box): what's out of it before and after doesn't animate */
  view?: Box;
  /** Smallest move that animates, px (below it the row just takes its place) */
  minPx?: number;
  /** Reduced motion: nothing moves, what comes and goes fades */
  reduced?: boolean;
  /** ms for a fade (what comes or goes with reduced motion, or a leave's opacity) */
  fadeMs?: number;
  /** Corner radius of what comes or goes, for its clip */
  radius?: number;
}

const visible = (b: Box, view: Box | undefined) =>
  !view ||
  (b.y + b.h > view.y && b.y < view.y + view.h && b.x + b.w > view.x && b.x < view.x + view.w);

/**
 * The plan for a layout change: what's in both moves from where it was (a translate back to its
 * old place, played to rest), what came is uncovered from its top edge down, what went is covered
 * from its bottom edge up where it was. Elements out of `view` before and after are left alone.
 */
export function planLayout(
  before: Map<string, Box>,
  after: Map<string, Box>,
  opts: LayoutOptions,
): Plan {
  const curve = opts.curve ?? CURVES.out;
  const minPx = opts.minPx ?? 1;
  const fadeMs = opts.fadeMs ?? 120;
  const r = opts.radius ?? 0;
  const tracks: Track[] = [];
  for (const [key, now] of after) {
    const was = before.get(key);
    if (!was) {
      if (!visible(now, opts.view)) continue;
      tracks.push(
        opts.reduced
          ? fadeTrack(key, 'enter', 0, 1, fadeMs)
          : {
              key,
              kind: 'enter',
              from: {
                ...REST,
                opacity: 0,
                clip: { top: 0, right: 0, bottom: shut(now.h), left: 0, r },
              },
              to: REST,
              duration: opts.duration,
              delay: 0,
              curve,
              fade: { curve: CURVES.out, duration: Math.min(fadeMs, opts.duration), delay: 0 },
            },
      );
      continue;
    }
    if (opts.reduced) continue;
    const dx = was.x - now.x;
    const dy = was.y - now.y;
    if (Math.abs(dx) < minPx && Math.abs(dy) < minPx) continue;
    if (!visible(was, opts.view) && !visible(now, opts.view)) continue;
    tracks.push({
      key,
      kind: 'move',
      from: { ...REST, tx: dx, ty: dy },
      to: REST,
      duration: opts.duration,
      delay: 0,
      curve,
    });
  }
  for (const [key, was] of before) {
    if (after.has(key) || !visible(was, opts.view)) continue;
    tracks.push(
      opts.reduced
        ? fadeTrack(key, 'leave', 1, 0, fadeMs)
        : {
            key,
            kind: 'leave',
            from: { ...REST, clip: { top: 0, right: 0, bottom: 0, left: 0, r } },
            to: {
              ...REST,
              opacity: 0,
              clip: { top: 0, right: 0, bottom: shut(was.h), left: 0, r },
            },
            duration: opts.duration,
            delay: 0,
            curve,
            fade: { curve: CURVES.in, duration: Math.min(fadeMs, opts.duration), delay: 0 },
          },
    );
  }
  return { tracks };
}

function fadeTrack(key: string, kind: Kind, from: number, to: number, ms: number): Track {
  return {
    key,
    kind,
    from: { ...REST, opacity: from },
    to: { ...REST, opacity: to },
    duration: ms,
    delay: 0,
    curve: CURVES.out,
  };
}

const mix = (a: number, b: number, p: number) => a + (b - a) * p;

const progress = (curve: Curve, duration: number, delay: number, t: number) =>
  duration <= 0 ? (t >= delay ? 1 : 0) : curve.y(Math.min(1, Math.max(0, (t - delay) / duration)));

/** Opacity at progress `p` along stops from `a` (at 0) to `b` (at 1), straight between them */
export function stopsAt(a: number, stops: [number, number][], b: number, p: number) {
  const pts: [number, number][] = [[0, a], ...stops, [1, b]];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    if (p <= x1) return x1 === x0 ? y1 : y0 + ((y1 - y0) * (p - x0)) / (x1 - x0);
  }
  return b;
}

/** Where a track has its element `t` ms after its plan started */
export function sample(track: Track, t: number): Frame {
  const p = progress(track.curve, track.duration, track.delay, t);
  const q = track.fade ? progress(track.fade.curve, track.fade.duration, track.fade.delay, t) : p;
  const opacity = track.opacityStops
    ? stopsAt(track.from.opacity, track.opacityStops, track.to.opacity, p)
    : mix(track.from.opacity, track.to.opacity, q);
  const c = track.cut ? progress(track.cut.curve, track.cut.duration, track.cut.delay, t) : p;
  const { from: a, to: b } = track;
  let clip: Inset | null = null;
  if (a.clip || b.clip) {
    const ca = a.clip ?? { top: 0, right: 0, bottom: 0, left: 0, r: b.clip!.r };
    const cb = b.clip ?? { top: 0, right: 0, bottom: 0, left: 0, r: ca.r };
    clip =
      c >= 1 && !b.clip
        ? null
        : {
            top: mix(ca.top, cb.top, c),
            right: mix(ca.right, cb.right, c),
            bottom: mix(ca.bottom, cb.bottom, c),
            left: mix(ca.left, cb.left, c),
            r: mix(ca.r, cb.r, c),
          };
  }
  return {
    tx: mix(a.tx, b.tx, p),
    ty: mix(a.ty, b.ty, p),
    sx: mix(a.sx, b.sx, p),
    sy: mix(a.sy, b.sy, p),
    opacity,
    clip,
  };
}

/** How long a plan plays, ms */
export const length = (plan: Plan) =>
  Math.max(
    0,
    ...plan.tracks.map((t) =>
      Math.max(
        t.delay + t.duration,
        t.fade ? t.fade.delay + t.fade.duration : 0,
        t.cut ? t.cut.delay + t.cut.duration : 0,
      ),
    ),
  );

/**
 * A layout change while `plan` is `t` ms in: each element goes on from where it's drawn now
 * (`sample`), towards its new place, never from the end of the old plan. What only moves keeps
 * its speed (`continueFrom`'s curve), so an interruption shows no kink.
 */
export function interrupt(
  plan: Plan,
  t: number,
  before: Map<string, Box>,
  after: Map<string, Box>,
  opts: LayoutOptions,
): Plan {
  const drawn = new Map<string, Frame>();
  for (const track of plan.tracks) drawn.set(track.key, sample(track, t));
  // Where each one is on the screen now: its layout box plus what the old plan has it moved by.
  const seen = new Map<string, Box>();
  for (const [key, box] of before) {
    const f = drawn.get(key);
    seen.set(key, f ? { ...box, x: box.x + f.tx, y: box.y + f.ty } : box);
  }
  const next = planLayout(seen, after, opts);
  for (const track of next.tracks) {
    const f = drawn.get(track.key);
    const old = plan.tracks.find((o) => o.key === track.key);
    if (!f || !old) continue;
    // A clip or fade under way goes on from where it is.
    track.from = { ...track.from, opacity: f.opacity, clip: f.clip ?? track.from.clip };
    carry(track, old, t);
  }
  return next;
}

/**
 * Makes `track` (a move, from where its element is drawn now) set off at the speed `old` has it
 * at `t` ms: no kink where one motion takes over from another.
 */
export function carry(track: Track, old: Track, t: number) {
  if (track.kind !== 'move' || old.kind !== 'move') return track;
  const speed = velocity(old, t);
  track.curve = continueFrom(track.from, speed, track.duration);
  // Moving away from where it now rests: it goes on a little and turns.
  track.turns = speed.x * track.from.tx + speed.y * track.from.ty > 0;
  return track;
}

/** How many times a curve turns back on itself (a spring's overshoots): its progress' extremes */
export function turnsOf(curve: Curve, samples = 200) {
  let n = 0;
  let dir = 0;
  let last = curve.y(0);
  for (let i = 1; i <= samples; i++) {
    const y = curve.y(i / samples);
    const d = Math.sign(round4(y - last));
    if (d && dir && d !== dir) n++;
    if (d) dir = d;
    last = y;
  }
  return n;
}

/** px/ms an element moves at along the line of its translate, `t` ms in */
export function velocity(track: Track, t: number) {
  const h = 1;
  const a = sample(track, t);
  const b = sample(track, t + h);
  return { x: (b.tx - a.tx) / h, y: (b.ty - a.ty) / h };
}

/**
 * The curve for a glide from `from` to rest in `duration` ms that sets off at `speed`, ending like
 * `EASE.inOut` (composite.ts `easeFrom`, which this mirrors for two axes: the axis it moves most
 * on sets it).
 */
export function continueFrom(from: Frame, speed: { x: number; y: number }, duration: number) {
  const [d, s] = Math.abs(from.ty) >= Math.abs(from.tx) ? [from.ty, speed.y] : [from.tx, speed.x];
  if (Math.abs(s) < 1e-3 || Math.abs(d) < 1e-3) return CURVES.inOut;
  // Progress towards rest per unit of time at the start.
  const slope = (-s * duration) / d;
  const x1 = Math.max(0.05, Math.min(0.3, 1 / Math.abs(slope)));
  const y1 = Math.max(-1, Math.min(1, slope * x1));
  return bezier(round4(x1), round4(y1), 0.35, 1);
}
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
/** Two frames drawn the same (to a thousandth) */
export function sameFrame(a: Frame, b: Frame) {
  const ca = a.clip;
  const cb = b.clip;
  return (
    near(a.tx, b.tx) &&
    near(a.ty, b.ty) &&
    near(a.sx, b.sx) &&
    near(a.sy, b.sy) &&
    near(a.opacity, b.opacity) &&
    (ca === cb ||
      (!!ca &&
        !!cb &&
        near(ca.top, cb.top) &&
        near(ca.right, cb.right) &&
        near(ca.bottom, cb.bottom) &&
        near(ca.left, cb.left) &&
        near(ca.r, cb.r)))
  );
}

export interface Violation {
  key: string;
  rule: string;
  detail: string;
}

/**
 * The rules a plan must keep (also checked at runtime in dev and test builds, self-check.ts).
 * `samples` points per track.
 */
export function checkPlan(plan: Plan, samples = 60): Violation[] {
  const out: Violation[] = [];
  const keys = new Set<string>();
  for (const track of plan.tracks) {
    const { key } = track;
    if (keys.has(key)) out.push({ key, rule: 'one-owner', detail: 'two tracks for one element' });
    keys.add(key);
    const nums = [track.from, track.to].flatMap((f) => [
      f.tx,
      f.ty,
      f.sx,
      f.sy,
      f.opacity,
      ...(f.clip ? [f.clip.top, f.clip.right, f.clip.bottom, f.clip.left, f.clip.r] : []),
    ]);
    if (!nums.every(Number.isFinite))
      out.push({ key, rule: 'finite', detail: 'a value is not finite' });
    if (track.duration < 0 || track.delay < 0)
      out.push({ key, rule: 'time', detail: 'negative duration or delay' });
    // Ends at rest, so what's under the animation is the end state (no snap when it ends).
    if ((track.kind === 'move' || track.kind === 'enter') && !atRest(track.to))
      out.push({ key, rule: 'ends-at-rest', detail: JSON.stringify(track.to) });
    // Never back the way it came: each axis goes one way.
    const end = length({ tracks: [track] });
    let last = sample(track, 0);
    let dirX = 0;
    let dirY = 0;
    let turnsLeft = typeof track.turns === 'number' ? track.turns : track.turns ? 1 : 0;
    for (let i = 1; i <= samples; i++) {
      const f = sample(track, (end * i) / samples);
      const sx = Math.sign(round4(f.tx - last.tx));
      const sy = Math.sign(round4(f.ty - last.ty));
      if ((dirX && sx && sx !== dirX) || (dirY && sy && sy !== dirY)) {
        if (turnsLeft-- > 0) {
          dirX = sx || dirX;
          dirY = sy || dirY;
          last = f;
          continue;
        }
        out.push({ key, rule: 'turns-back', detail: `at ${Math.round((end * i) / samples)} ms` });
        break;
      }
      dirX ||= sx;
      dirY ||= sy;
      last = f;
    }
    const final = sample(track, end);
    if ((track.kind === 'move' || track.kind === 'enter') && !atRest(final))
      out.push({ key, rule: 'lands', detail: `drawn at ${JSON.stringify(final)} when it ends` });
    // A pose ends where it's written: what's under the animation is what it shows as it ends.
    if (track.kind === 'pose' && !sameFrame(final, track.to))
      out.push({
        key,
        rule: 'lands',
        detail: `drawn at ${JSON.stringify(final)}, rests at ${JSON.stringify(track.to)}`,
      });
  }
  return out;
}

/**
 * The biggest jump of one element between two frames `frameMs` apart, relative to its moves on
 * the frames around it (what motion:check's probe calls a jump: px over `jumpPx` and `ratio` ×
 * the speed of its neighbours). Empty when it moves smoothly.
 */
export function jumps(
  track: Track,
  frameMs = 1000 / 60,
  jumpPx = 6,
  ratio = 3,
  /** px it moved on the frame before the track started (it took over from another) */
  lead = 0,
): number[] {
  const end = length({ tracks: [track] });
  const pts: { x: number; y: number }[] = [];
  for (let t = 0; t <= end + frameMs; t += frameMs) {
    const f = sample(track, t);
    pts.push({ x: f.tx, y: f.ty });
  }
  const steps = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y));
  const out: number[] = [];
  steps.forEach((s, i) => {
    const around = Math.max(i ? steps[i - 1]! : lead, steps[i + 1] ?? 0, 0.5);
    if (s > jumpPx && s > around * ratio) out.push(i);
  });
  return out;
}
