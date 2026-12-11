import type { FloatTune } from './float-card';
import { SHEET_FLICK, settleSheet } from './sheet';

/**
 * Where /dev/open's floating card goes when a swipe on it is let go (FloatTaskCard.svelte): full
 * screen, back to the card or closed. Four ways to decide, the lab's "Decides by":
 *
 * - `share`: past a share of the way to the next state, or flicked that way past a little of it.
 *   The swipe to close of the card in place before it (tuned in its /dev/swipe lab): 40 %,
 *   1.2 px/ms after 12 %.
 * - `momentum`: where it would come to rest at the speed it was let go (it slows down like a
 *   scrolled list, `rate` per ms), then the state nearest that. Apple's "Designing Fluid
 *   Interfaces" (WWDC 2018): velocity × rate / (1 − rate); UIScrollView's rates are 0.998
 *   (normal) and 0.99 (fast).
 * - `material`: Android's BottomSheetBehavior.onViewReleased (material-components-android):
 *   any fling up expands, a fling down collapses, none settles to the nearest; it hides when 0.1 s
 *   ahead puts it more than half its height below where it rests, and it was flung (500 px/s,
 *   device px) or let go below the screen's middle. Slower than 50 dp/s isn't a fling
 *   (ViewConfiguration).
 * - `vaul`: the web drawer (emilkowalski/vaul): its speed is the drag's average, not the last
 *   moment's; above 2 px/ms it goes all the way, above 0.4 px/ms (within 40 % of the screen) one
 *   state on, else to the nearest. Down from the card it's a plain drawer: closed above
 *   0.4 px/ms or past 25 % of its height.
 */
export type FloatDecider = 'share' | 'momentum' | 'material' | 'vaul';

export type FloatState = 'full' | 'card' | 'closed';

export type FloatSwipe = {
  from: 'card' | 'full';
  /** px dragged, + down */
  dy: number;
  /** px/ms as it was let go, + down */
  v: number;
  /** px/ms over the whole drag, from the press (vaul's) */
  avg: number;
  /** A card that went up into its morph: it can't close any more, only go on or back */
  morphing: boolean;
  /** Each state's place along the drag, from where it started (px, + down) */
  at: Record<FloatState, number>;
  /** The card's height where it rests (Android's peek) */
  peek: number;
  /** From where it started, how far down is the screen's middle (Android's "released low") */
  low: number;
  /** The screen's height */
  screen: number;
  /** Device px per CSS px (Android's fling speeds are in device px) */
  dpr: number;
};

export type FloatDecision = { to: FloatState; why: string };

const px = (n: number) => `${Math.round(n)} px`;
const pct = (n: number) => `${Math.round(n * 100)} %`;
const speed = (n: number) => `${Math.abs(n).toFixed(2)} px/ms`;

/** Of `states`, the one nearest `y` */
function nearest(s: FloatSwipe, y: number, states: FloatState[]): FloatState {
  return states.reduce((a, b) => (Math.abs(s.at[b] - y) < Math.abs(s.at[a] - y) ? b : a));
}

export function decide(k: FloatTune, s: FloatSwipe): FloatDecision {
  switch (k.decide) {
    case 'momentum':
      return momentum(k, s);
    case 'material':
      return material(k, s);
    case 'vaul':
      return vaul(k, s);
    default:
      return share(k, s);
  }
}

/**
 * Full screen, pulled up past the end of what it holds (`dy` < 0) and let go: closed (saved) or
 * back (VBFnoNnj: swiping up beyond the bottom should close the task). The sheets'
 * own rule (lib/sheet.ts `settleSheet`), upside down: flicked up, or let go past 30 % of the
 * screen, it goes on off the top.
 */
export function upClose(s: Pick<FloatSwipe, 'dy' | 'v' | 'screen'>): FloatDecision {
  const { closes } = settleSheet(Math.max(0, -s.dy), -s.v, [0, s.screen]);
  if (!closes)
    return { to: 'full', why: `up, short of 30 % of the screen (${px(0.3 * s.screen)})` };
  return -s.v > SHEET_FLICK
    ? { to: 'closed', why: `flicked up ${speed(s.v)}` }
    : { to: 'closed', why: `up past 30 % of the screen (${px(0.3 * s.screen)})` };
}

function share(k: FloatTune, s: FloatSwipe): FloatDecision {
  const { dy, v, at } = s;
  if (s.from === 'card') {
    if (dy < 0 || s.morphing) {
      const way = at.card - at.full;
      if (v <= -k.flick && -dy >= k.flickMin * way) return { to: 'full', why: `flick ${speed(v)}` };
      const need = k.up * way;
      return -dy >= need
        ? { to: 'full', why: `past ${pct(k.up)} of the way (${px(need)})` }
        : { to: 'card', why: `short of ${pct(k.up)} of the way (${px(need)})` };
    }
    const way = at.closed - at.card;
    if (v >= k.flick && dy >= k.flickMin * way) return { to: 'closed', why: `flick ${speed(v)}` };
    const need = k.down * way;
    return dy >= need
      ? { to: 'closed', why: `past ${pct(k.down)} of its height (${px(need)})` }
      : { to: 'card', why: `short of ${pct(k.down)} of its height (${px(need)})` };
  }
  const way = at.card - at.full;
  const close = k.fullClose * s.screen;
  if (dy >= close) return { to: 'closed', why: `past ${pct(k.fullClose)} of the screen` };
  if (v >= k.flickClose && dy >= k.flickMin * way)
    return { to: 'closed', why: `hard flick ${speed(v)}` };
  if (v >= k.flick && dy >= k.flickMin * way) return { to: 'card', why: `flick ${speed(v)}` };
  const need = k.minimize * way;
  return dy >= need
    ? { to: 'card', why: `past ${pct(k.minimize)} of the way (${px(need)})` }
    : { to: 'full', why: `short of ${pct(k.minimize)} of the way (${px(need)})` };
}

function momentum(k: FloatTune, s: FloatSwipe): FloatDecision {
  const ahead = s.v * (k.rate / (1 - k.rate));
  const rest = s.dy + ahead;
  const states: FloatState[] =
    s.from === 'card' && s.morphing ? ['full', 'card'] : ['full', 'card', 'closed'];
  const to = nearest(s, rest, states);
  return { to, why: `comes to rest at ${rest >= 0 ? '+' : '−'}${px(Math.abs(rest))}` };
}

function material(k: FloatTune, s: FloatSwipe): FloatDecision {
  // ViewDragHelper: slower than the minimum fling (50 dp/s) is no speed at all.
  const v = Math.abs(s.v) < 0.05 ? 0 : s.v;
  if (v < 0) return { to: 'full', why: `flung up (${speed(v)})` };
  // shouldHide: below where the card rests, 0.1 s ahead past half its height…
  const below = s.dy - s.at.card;
  const ahead = below + v * 1000 * k.hideFriction;
  if (!s.morphing && below >= 0 && ahead / s.peek > k.hideAt) {
    // …and flung (500 px/s, device px) or let go below the screen's middle.
    if (v > 0.5 / s.dpr) return { to: 'closed', why: `hides: flung down ${speed(v)}` };
    if (s.dy >= s.low) return { to: 'closed', why: 'hides: let go below the middle' };
    // (Android expands here, a sheet sized to its content having nothing between; nearer is
    // the card.)
  }
  if (v === 0) return { to: nearest(s, s.dy, ['full', 'card']), why: 'no fling: the nearest' };
  return { to: 'card', why: `flung down (${speed(v)})` };
}

function vaul(k: FloatTune, s: FloatSwipe): FloatDecision {
  const up = s.dy < 0;
  if (s.avg > k.vaulHard)
    return s.morphing && !up
      ? { to: 'card', why: `hard flick ${speed(s.avg)}, but it went up first` }
      : { to: up ? 'full' : 'closed', why: `hard flick ${speed(s.avg)}: all the way` };
  if (s.from === 'card' && !up && !s.morphing) {
    if (s.avg > k.vaulFlick) return { to: 'closed', why: `flick ${speed(s.avg)} on average` };
    const need = k.vaulClose * s.peek;
    return s.dy >= need
      ? { to: 'closed', why: `past ${pct(k.vaulClose)} of its height (${px(need)})` }
      : { to: 'card', why: `short of ${pct(k.vaulClose)} of its height (${px(need)})` };
  }
  if (s.avg > k.vaulFlick && Math.abs(s.dy) < 0.4 * s.screen) {
    return { to: up ? 'full' : 'card', why: `flick ${speed(s.avg)} on average: one state on` };
  }
  return { to: nearest(s, s.dy, ['full', 'card']), why: 'the nearest' };
}

/**
 * The finger's speed as it was let go at `now` (px/ms, positive: the way that closes from `edge`),
 * over the last ~100 ms of its `trail` ([time, y]). A finger that rested 80 ms or more before
 * letting go has no speed (as Android's and iOS's trackers read it: a held drag isn't a flick); a
 * last move inside that but alone in the window (a slow or janky stream) is measured from the one
 * before it.
 */
export function releaseSpeed(trail: [number, number][], now: number, edge: 'top' | 'bottom') {
  const last = trail.at(-1);
  if (!last || now - last[0] >= 80) return 0;
  let recent = trail.filter(([t]) => now - t < 100);
  if (recent.length < 2) recent = trail.slice(-2);
  if (recent.length < 2) return 0;
  const [t0, y0] = recent[0]!;
  const [t1, y1] = recent.at(-1)!;
  return t1 > t0 ? ((y1 - y0) / (t1 - t0)) * (edge === 'top' ? 1 : -1) : 0;
}
