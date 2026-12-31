/**
 * Svelte transitions that play through the runtime (`in:motionIn={…}`, `out:motionOut={…}`): for
 * what comes and goes on its own, outside a list (menus, popovers, tooltips, toasts, sheets, a
 * dock). Svelte only waits the duration before it removes the element; the motion itself is
 * `play()`'s: Web Animations on the compositor, one owner, the end state under it, interruptible
 * (an `out` while the `in` plays goes on from where it is drawn).
 *
 * Presets use the app's tokens. With reduced motion everything is a fade (`fade` keeps its own).
 */
import { slowed } from '../../animation-speed';
import { rootNumber } from '../../root-style';
import { MOTION, reducedMotion } from '../tokens';
import { appLeaves } from './app-leaves';
import { CURVES, REST, type Curve, type Frame, type Track } from './plan';
import { ownerOf, play, type Target } from './play';

export type Side = 'top' | 'bottom' | 'left' | 'right';

export interface Preset {
  /** What it comes from and goes to (at rest is where it shows) */
  away: Frame;
  /** What it goes to, when that isn't `away` (a menu comes in grown and nudged, goes as a fade) */
  outAway?: Frame;
  /** ms in, ms out */
  inMs: number;
  outMs: number;
  /** The curve coming in */
  curve: Curve;
  /** The curve going (default `in`: things leave quicker than they came) */
  outCurve?: Curve;
}

const off = (side: Side | undefined, px: number): Pick<Frame, 'tx' | 'ty'> => {
  switch (side) {
    case 'top':
      return { tx: 0, ty: -px };
    case 'bottom':
      return { tx: 0, ty: px };
    case 'left':
      return { tx: -px, ty: 0 };
    case 'right':
      return { tx: px, ty: 0 };
    default:
      return { tx: 0, ty: 0 };
  }
};

/** The root font size in px (the app's is 17): the UI kit's distances were rem */
const rem = () => rootNumber('font-size') || 16;

/**
 * As they were before the runtime (tw-animate-css's classes and Svelte's `fade`), exactly:
 * - `fade`: opacity only, linear both ways, as Svelte's `fade` (toasts, the dock's parts).
 * - `pop`: menus, popovers, selects, tooltips, dialogs: in from 96 % and 0.25 rem from the side
 *   it opened on (`side`: where it sits from its trigger; it comes from the trigger's way), out as a
 *   fade only; CSS `ease` both ways (`data-open:zoom-in-96 slide-in-from-*-1`, `fade-out-0`).
 * - `sheet`: the UI kit's sheets, 2.5 rem from the edge they sit on (`side`) with a fade, both
 *   ways, on `ease` (`slide-in-from-*-10`); `by` (px) for a sheet that comes by its own size.
 * - `scrim`: a fade over `pop`'s times on `ease`: the UI kit's overlays, the file viewer.
 * - `step`: the next step of a flow in place, 40 px from `side` (right: on, left: back), a third
 *   visible from the start, so no frame is empty; the last one is simply gone.
 * - `rise`: a dock or bar coming up from below by a few px.
 */
export function preset(
  name: 'fade' | 'pop' | 'sheet' | 'scrim' | 'step' | 'rise',
  opts: { side?: Side; by?: number } = {},
): Preset {
  switch (name) {
    case 'fade':
      return {
        away: { ...REST, opacity: 0 },
        inMs: MOTION.fade,
        outMs: MOTION.fade,
        curve: CURVES.linear,
        outCurve: CURVES.linear,
      };
    case 'pop': {
      // From the trigger's way: a menu below its trigger comes down from it.
      const from = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
      return {
        away: {
          ...REST,
          opacity: 0,
          sx: 0.96,
          sy: 0.96,
          ...off(opts.side && from[opts.side], 0.25 * rem()),
        },
        outAway: { ...REST, opacity: 0 },
        inMs: MOTION.pop,
        outMs: MOTION.popOut,
        curve: CURVES.ease,
        outCurve: CURVES.ease,
      };
    }
    case 'sheet': {
      const side = opts.side ?? 'bottom';
      return {
        away: { ...REST, opacity: opts.by ? 1 : 0, ...off(side, opts.by ?? 2.5 * rem()) },
        inMs: MOTION.sheet,
        outMs: MOTION.sheetOut,
        curve: opts.by ? CURVES.sheet : CURVES.ease,
        outCurve: opts.by ? undefined : CURVES.ease,
      };
    }
    case 'scrim':
      return {
        away: { ...REST, opacity: 0 },
        inMs: MOTION.pop,
        outMs: MOTION.popOut,
        curve: CURVES.ease,
        outCurve: CURVES.ease,
      };
    case 'step':
      return {
        away: { ...REST, opacity: 0.35, ...off(opts.side ?? 'right', 40) },
        inMs: MOTION.sheet,
        outMs: 0,
        curve: CURVES.sheet,
      };
    case 'rise':
      return {
        away: { ...REST, opacity: 0, ty: 12 },
        inMs: MOTION.move,
        outMs: MOTION.popOut,
        curve: CURVES.out,
      };
  }
}

export interface MotionParams {
  preset: Preset;
  /** Reduced motion (default: the app's setting) */
  reduced?: boolean;
  /** Keep the layer after the motion (default: no) */
  keep?: boolean;
  delay?: number;
}

const fadeOnly = (f: Frame): Frame => ({ ...REST, opacity: f.opacity === 1 ? 0 : f.opacity });

/** The track of a coming or going `p` (pure: tested on its own) */
export function trackFor(key: string, dir: 'in' | 'out', p: MotionParams): Track {
  const reduced = p.reduced ?? reducedMotion();
  const away = reduced ? fadeOnly(p.preset.away) : p.preset.away;
  const ms = reduced ? MOTION.fade : dir === 'in' ? p.preset.inMs : p.preset.outMs;
  return dir === 'in'
    ? {
        key,
        kind: 'enter',
        from: away,
        to: REST,
        duration: ms,
        delay: p.delay ?? 0,
        curve: reduced ? CURVES.out : p.preset.curve,
      }
    : {
        key,
        kind: 'leave',
        from: REST,
        to: reduced ? away : (p.preset.outAway ?? away),
        duration: ms,
        delay: p.delay ?? 0,
        curve: p.preset.outCurve ?? CURVES.in,
      };
}

/** Where an element taken over mid-motion is drawn, as a track's frame (its running owner's) */
function drawnFrom(el: Target): Frame | null {
  return ownerOf(el)?.playing.drawn() ?? null;
}

/**
 * A leaving element and what it controls marked closed: a submenu open from it (bits-ui portals it
 * elsewhere, its trigger's `aria-controls`) goes with it, but Svelte pauses what's inside an outro,
 * so it would still say `open` until the menu is gone (Escape right after a ⋯ › More item did
 * nothing, late-edits.spec).
 */
function markClosed(node: Element) {
  if (node.hasAttribute('data-state')) node.setAttribute('data-state', 'closed');
  for (const c of node.querySelectorAll('[aria-controls]')) {
    const sub = document.getElementById(c.getAttribute('aria-controls')!);
    if (sub && sub !== node && !node.contains(sub) && sub.getAttribute('data-state') === 'open')
      markClosed(sub);
  }
}

function run(node: Element, dir: 'in' | 'out', p: MotionParams) {
  const el = node as unknown as Target;
  // Going: closed from its first frame, as bits-ui marks what fades out (Svelte stops updating an
  // element as its outro starts, so it would still say `open`): what checks for an open menu or
  // dialog (a shortcut's `overlayOpen`, focus handling) doesn't count one that's leaving.
  if (dir === 'out') markClosed(node);
  const track = trackFor((node as HTMLElement).dataset?.slot ?? node.tagName, dir, p);
  // Taken over (out while in plays, or back): from where it's drawn, not from its start.
  const now = drawnFrom(el);
  if (now) track.from = now;
  play(el, track, { keep: p.keep });
  return { duration: slowed(track.duration + track.delay) };
}

/** `in:motionIn={{ preset: preset('pop', { side }) }}` */
export const motionIn = (node: Element, p: MotionParams) => run(node, 'in', p);

/** `out:motionOut={{ preset: preset('pop', { side }) }}` */
export const motionOut = (node: Element, p: MotionParams) => run(node, 'out', p);

/**
 * `motionOut` for what goes with the page around it too (`out:motionOutGlobal|global={…}`): when
 * that's the whole app, at once (app-leaves.ts). A dialog over the app keeps its own fade.
 */
export const motionOutGlobal = (node: Element, p: MotionParams) =>
  appLeaves() ? { duration: 0 } : motionOut(node, p);
