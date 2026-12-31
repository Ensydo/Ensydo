import {
  CURVES,
  REST,
  bezier,
  curveOf,
  sample,
  turnsOf,
  velocity,
  type Track,
} from './motion/runtime/plan.js';

/** (Moved into the runtime's planner; kept here for what imports it from here.) */
export { bezier };
import { ownerOf, play, settle, timelineNow } from './motion/runtime/play.js';
type Bezier = ReturnType<typeof bezier>;

/** A glide by a length to rest (to 0) as `glideToRest` plays it */
interface Glide {
  animation: Animation;
  /** Where it starts, in px */
  from: number;
  /** When, on the document's timeline (null: not yet; it starts with its first frame) */
  start: number | null;
  duration: number;
  ease: Bezier;
}

/** Where `g` has `el` at `now` (px from rest) and how fast it moves there (px/ms) */
export function glideAt(g: Pick<Glide, 'from' | 'start' | 'duration' | 'ease'>, now: number) {
  if (g.start === null) return { at: g.from, speed: 0 };
  const x = (now - g.start) / g.duration;
  if (x >= 1) return { at: 0, speed: 0 };
  if (x <= 0) return { at: g.from, speed: 0 };
  return { at: g.from * (1 - g.ease.y(x)), speed: (-g.from * g.ease.slope(x)) / g.duration };
}

/**
 * The easing for a glide from `from` px to rest in `duration` ms that sets off at `speed` px/ms (that
 * of the glide it takes over from), and ends like `EASE.inOut` (cubic-bezier(0.65, 0, 0.35, 1)).
 */
export function easeFrom(from: number, speed: number, duration: number) {
  if (Math.abs(speed) < 1e-3) return bezier(0.65, 0, 0.35, 1);
  // The progress' slope at the start: the speed towards rest, in units of from per duration
  // (below 0 when it moves away from rest: it goes on that way a little, then turns).
  const s = Math.abs(from) < 1e-3 ? Math.sign(-speed * from) * 20 : (-speed * duration) / from;
  // Steeper by a nearer first control point, so it never goes far past where it is or rest.
  const x1 = Math.max(0.05, Math.min(0.3, 1 / Math.abs(s)));
  return bezier(round(x1), round(Math.max(-1, Math.min(1, s * x1))), 0.35, 1);
}
const round = (n: number) => Math.round(n * 1e4) / 1e4;

/**
 * Glides `el` vertically from `by` px to rest, by `prop`, through the motion runtime. One already
 * gliding it is taken over: the new one starts where that one has it now plus `by`, at its speed
 * (`carry`), and ends at rest, on the compositor. Adding each onto those still running (composite
 * 'add') played them on the main thread (kZqxBaSm): the room of the + drag moves on every frame a
 * finger sweeps over the rows. Started over from the same place each time, at rest, they never got
 * anywhere: this one keeps the speed and starts at once. By `translate`, onto what
 * holds it there (a new task's card holds the rows below it by their own `translate`, VHHP5Im1).
 * `_keyframe` is kept for its callers: the runtime writes the keyframes. `axis`: sideways (`tx`)
 * the same, for what stands side by side.
 */
export function glideToRest(
  el: Element,
  prop: 'translate' | 'transform',
  by: number,
  _keyframe: (px: number) => Keyframe,
  duration: number,
  axis: 'tx' | 'ty' = 'ty',
) {
  const target = el as HTMLElement;
  const was = ownerOf(target);
  const track: Track = {
    key: 'glide-to-rest',
    kind: 'move',
    from: { ...REST, [axis]: by },
    to: REST,
    duration,
    delay: 0,
    curve: CURVES.inOut,
  };
  let speed = 0;
  if (was) {
    const t = was.playing.time();
    const d = sample(was.track, t);
    speed = velocity(was.track, t)[axis === 'tx' ? 'x' : 'y'];
    const from = Math.round((by + d[axis]) * 100) / 100;
    track.from = { ...REST, [axis]: from };
    // As two glides added up: what's left of the one under way, on its own time (it ends when it
    // would have), and the new move's, on its curve. Taken over as one curve through those points;
    // one curve from here to rest lagged behind the rows' (fab-follow: the + outline 68 px behind
    // the finger). Its progress may turn back (the old one going the other way).
    if (Math.abs(from) >= 0.5) {
      const N = 32;
      const left = Array.from(
        { length: N + 1 },
        (_, i) =>
          sample(was.track, t + (duration * i) / N)[axis] + by * (1 - CURVES.inOut.y(i / N)),
      );
      const p = left.map((l) => 1 - l / from);
      p[0] = 0;
      p[N] = 1;
      // (A sum that really goes back, the old glide the other way, by more than half a px: as it is.
      // Else rounding's wobble isn't a turn: kept going one way, phone-fab-drag's `turns-back`.)
      const back = left.some(
        (l, i) =>
          i > 0 &&
          Math.sign(l - left[i - 1]!) === Math.sign(from) &&
          Math.abs(l - left[i - 1]!) > 0.5,
      );
      // (Nor past rest and back by less: capped there, it ends at rest, not ~1 px past it, as the
      // old glide carried the sum over it, phone-board-fab-drag's `lands`.)
      if (!back) for (let i = 1; i <= N; i++) p[i] = Math.min(1, Math.max(p[i]!, p[i - 1]!));
      const ys = p.map((v) => `${Math.round(v * 10000) / 10000}`);
      track.curve = curveOf(`linear(${ys.join(', ')})`);
      const turns = turnsOf(track.curve);
      if (turns) track.turns = turns;
    }
  }
  // (Where it ends already, at rest: nothing to play; one still going ends there.)
  if (Math.abs(track.from[axis]) < 0.5 && Math.abs(speed) < 0.01) {
    if (was) settle(target);
    return null;
  }
  return play(target, track, {
    via: prop,
    onto: prop === 'translate',
    // (Taking over: from this frame on, where the last one left it.)
    startTime: was ? timelineNow() : null,
    name: 'glide-to-rest',
  });
}
/**
 * An animation on a scroll timeline (the phone's scroll indicator, YfRgQ4nY): it follows a scroll
 * position, not time, so it never "runs" towards an end, and at the scroll's end it reads
 * `finished` while still drawing where the scroll is.
 */
export function scrollDriven(a: Animation) {
  return a.timeline !== null && !(a.timeline instanceof DocumentTimeline);
}
