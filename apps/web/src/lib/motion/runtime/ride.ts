/**
 * The task card's ride (FloatTaskCard, azenI0jP): opening, the card is its
 * row's strip at first, exactly over the row, its title on the row's title, and rises with it,
 * growing to its size; closing, it goes down into its row as one and is gone the frame its row
 * shows. This is the one handoff left between two nodes (the row and the card), as data: a pure
 * plan from measured geometry, so "it starts on the row and lands on the row" is a unit test
 * (ride.test.ts) instead of a browser replay.
 *
 * Parts, each a track: the card (moved and cut), its surface and shadow (a layer under it, cut the
 * same: the clip cuts the card's own shadow), its title (moved and scaled from its top left onto
 * the row's first line, cut to the lines the row shows), its checkbox (onto the row's), a copy of
 * the row's details (riding with the title, fading), and closing, what else the card holds
 * (fading out before the row's details are in).
 */
import { CURVES, REST, atRest, sample, type Frame, type Inset, type Track } from './plan';

/** The ends of a ride a twin of its title is drawn at (FloatTaskCard's `rowTwin`, `cardTwin`) */
export interface TwinEnds {
  row?: boolean;
  card?: boolean;
  /** Device px per CSS px (`rideWindow`) */
  dpr?: number;
}

/** A box on the screen, viewport px */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}
/**
 * A title's first line: its left edge, its line's middle (its baseline, as the app measures it),
 * its font size, the height its lines take, and how wide its text is (where known)
 */
export interface Line {
  left: number;
  mid: number;
  fs: number;
  h: number;
  width?: number;
}

export interface RideGeometry {
  /** The card where it rests (unmoved, uncut) */
  card: Rect;
  /** Its corners at rest, px */
  radius: number;
  /** The row's own box (its line, without its subtasks) */
  row: Rect;
  /** A row's corners, px */
  rowRadius: number;
  /** The card's title field (its box) and its first line */
  field: Rect;
  fieldLine: Line & { lh: number };
  /** The row's title's first line, where the card's must be on the row */
  rowLine: Line;
  /** The card's checkbox and the row's, if both have one */
  check?: { card: Rect; row: Rect };
  /** The row's details (a copy rides in the card): there when the row has any */
  meta?: boolean;
  /** Closing: what else the card holds fades (keys of its parts) */
  rest?: string[];
  /**
   * How far above its baseline its title's letters' middle is (their ink's centre), per px of its
   * size: what the eye follows (`eye`), and the twins (`twinPoint`): from there a twin's letters
   * are least far from the scaled title's, up and down.
   */
  ink?: number;
  /**
   * The scale across that lays the card's title's text on the row's as drawn: the row's first
   * line's text as wide as the card's at rest, measured (FloatTaskCard `rowAcross`). Where it
   * isn't known, the sizes' ratio. Text isn't drawn as wide as its size says: where letters are
   * placed on whole device px (Linux without subpixel positioning: Brave, Chrome's headless
   * shell), each size rounds its letters' advances its own way, and the scaled title landed up to
   * 2.6 % narrower or wider than the row's and stepped to it as the row showed (it "grew at the
   * end of closing", card-title-jump). Up and down it scales by the sizes' ratio.
   */
  across?: number;
  /**
   * A copy of the card's title laid out as its row lays its lines out (FloatTaskCard
   * `wrapTwin`) rides with it, the two cross-fading on the way. Scaled down to the row's size, the
   * card's title keeps its own line breaks, at its own width: a title of more than a line landed
   * narrower than the row's and widened to it the frame the row showed.
   */
  wrap?: boolean;
}

/**
 * Where the eye has a title's first line `l`: its left, and its letters' middle (`RideGeometry.ink`
 * above its baseline)
 */
export const eye = (g: RideGeometry, l: Line) => ({ left: l.left, y: l.mid - (g.ink ?? 0) * l.fs });

export const PARTS = ['card', 'surface', 'shadow', 'title', 'check', 'meta', 'wrap'] as const;
export type Part = (typeof PARTS)[number] | `rest:${string}`;

/** How far the card is moved down so its title's first line is on the row's */
export const rideDy = (g: RideGeometry) => g.rowLine.mid - g.fieldLine.mid;

/** The insets that cut the card (resting at `R`, moved down `dy`) to the box `b` */
export function cutTo(b: Rect, R: Rect, dy: number, r: number): Inset {
  return {
    top: Math.max(0, b.top - (R.top + dy)),
    right: Math.max(0, R.left + R.width - (b.left + b.width)),
    bottom: Math.max(0, R.top + R.height + dy - (b.top + b.height)),
    left: Math.max(0, b.left - R.left),
    r,
  };
}

/**
 * The title on the row's line: moved across and scaled from its top left so its first line is the
 * row's, at the row's size (the card carries it up and down: `dy` isn't in it), and cut to as many
 * lines as the row shows.
 */
export function titleOnRow(g: RideGeometry): Frame {
  const F = g.fieldLine;
  const r = g.field;
  const to = g.rowLine;
  const k = to.fs / F.fs;
  const sx = g.across ?? k;
  const tx = to.left - r.left - sx * (F.left - r.left);
  const ty = F.mid - r.top - k * (F.mid - r.top);
  const cut = Math.max(0, r.top + r.height - (F.mid - F.lh / 2 + to.h / k));
  return { ...REST, tx, ty, sx, sy: k, clip: { top: 0, right: 0, bottom: cut, left: 0, r: 0 } };
}

/** The card's checkbox on the row's, the card moved down `dy`, scaled from its top left */
export function checkOnRow(c: { card: Rect; row: Rect }, dy: number): Frame {
  const k = c.row.width / (c.card.width || 1);
  return { ...REST, tx: c.row.left - c.card.left, ty: c.row.top - c.card.top - dy, sx: k, sy: k };
}

const ON_CARD: Inset = { top: 0, right: 0, bottom: 0, left: 0, r: 0 };

/**
 * The ride's tracks: `open` from the row to the card, `close` from where each part is drawn now
 * (`from`, a ride turned back midway; at rest otherwise) down onto the row.
 */
export function planRide(
  g: RideGeometry,
  dir: 'open' | 'close',
  duration: number,
  from: Map<string, Frame> = new Map(),
): Map<Part, Track> {
  const dy = rideDy(g);
  const onRow: Record<string, Frame> = {
    card: { ...REST, ty: dy, clip: cutTo(g.row, g.card, dy, g.rowRadius) },
    title: titleOnRow(g),
  };
  onRow.surface = onRow.card!;
  onRow.shadow = { ...REST, opacity: 0 };
  const atCard: Record<string, Frame> = {
    card: { ...REST, clip: { ...ON_CARD, r: g.radius } },
    surface: { ...REST, clip: { ...ON_CARD, r: g.radius } },
    shadow: REST,
    title: { ...REST, clip: ON_CARD },
  };
  if (g.check) {
    onRow.check = checkOnRow(g.check, dy);
    atCard.check = REST;
  }
  if (g.meta) {
    // The copy rides with the title (its move, not its cut), shown on the row, gone on the card.
    // (Its own scale alike both ways, as metaCopy lays it out: not the title's across)
    const t = titleOnRow({ ...g, across: undefined });
    onRow.meta = { ...REST, tx: t.tx, ty: t.ty, sx: t.sx, sy: t.sy };
    atCard.meta = { ...REST, opacity: 0 };
  }
  if (g.wrap) {
    // The copy laid out as the row's lines rides as the title does (its move and its cut), shown on
    // the row, gone on the card; the title the other way round.
    onRow.wrap = onRow.title!;
    atCard.wrap = { ...atCard.title!, opacity: 0 };
    onRow.title = { ...onRow.title!, opacity: 0 };
  }
  const open = dir === 'open';
  const curve = open ? CURVES.sheet : CURVES.inOut;
  const out = new Map<Part, Track>();
  for (const key of Object.keys(onRow) as Part[]) {
    const a = open ? onRow[key]! : (from.get(key) ?? atCard[key]!);
    const b = open ? atCard[key]! : onRow[key]!;
    const track: Track = {
      key,
      // (Open, it rests on the card's own frame: a clip with its corners, not always rest.)
      kind: open ? (atRest(b) ? 'enter' : 'pose') : 'leave',
      from: a,
      to: b,
      duration,
      delay: 0,
      curve,
    };
    if (key === 'meta')
      // Open: gone within its first 40 %; close: in from 35 % on, whole the frame the row shows.
      track.fade = open
        ? { curve: CURVES.linear, duration: duration * 0.4, delay: 0 }
        : { curve: CURVES.linear, duration: duration * 0.65, delay: duration * 0.35 };
    // The title and its copy laid out as the row's cross-fade where the copy, its lines as long as
    // the row's at the row's size, runs little past the card's edge as it grows: opening, over its
    // first 12 %; closing, from 55 % to 92 % (whole for its last frames, as the row shows).
    // (Measured on a desktop: 30 px past it 11 % into the open, 40 px 55 % into the close.)
    // Closing, the copy comes in before the title goes (in by 80 %, the title out from 67 %): both
    // half-seen at once, their lines apart, the title faded to the page for a few frames, which
    // title-glide.spec reads as a blink (path-long-new).
    if (g.wrap && (key === 'title' || key === 'wrap'))
      track.fade = open
        ? { curve: CURVES.linear, duration: duration * 0.12, delay: 0 }
        : {
            curve: CURVES.linear,
            duration: duration * 0.25,
            delay: duration * (key === 'wrap' ? 0.55 : 0.67),
          };
    // Closing, the title's cut eases out: its extra lines are gone before it reaches the row.
    if ((key === 'title' || key === 'wrap') && !open)
      track.cut = { curve: CURVES.out, duration, delay: 0 };
    out.set(key, track);
  }
  if (!open)
    for (const r of g.rest ?? [])
      out.set(`rest:${r}`, {
        key: `rest:${r}`,
        kind: 'leave',
        from: from.get(`rest:${r}`) ?? REST,
        to: { ...REST, opacity: 0 },
        duration,
        delay: 0,
        curve: CURVES.linear,
        // Out from 15 % to 55 %: before the row's details are in, not cut by the clip.
        fade: { curve: CURVES.linear, duration: duration * 0.4, delay: duration * 0.15 },
      });
  return out;
}

/** Below this speed on the screen (px a 60 Hz frame) a twin carries the title (`rideWindow`) */
export const SLOW = 1;
/**
 * A window is half a frame at least (the row's end opening: its first frame, and the next one
 * the title's, never a frame on its edge); the two leave this part of the ride at least between
 * them
 */
const FRAME = 1000 / 60;
export const MIDDLE = 0.2;
/** The windows' steps, ms */
const STEP = 0.5;
/** No twins on a ride shorter than this, ms (its windows would be all of it) */
const SHORTEST = 2 * FRAME;
/** How far (device px) a scaled title's letters may be drawn off their place */
const RASTER = 0.5;
/**
 * How far (device px) the scaled title's letters may be from a twin's where the twin is drawn: a
 * twin keeps its end's size while the title's changes all the way (`rideWindow`)
 */
export const MATCH = 0.5;

/**
 * A twin's window at one end of a ride (`at`), in the plan's ms: where the title's first line
 * moves slower on the screen (the card's move and its own) than `SLOW`, from its end in: the
 * in-out curve's ends closing, the sheet's long tail opening; a frame where it's fast (the row's
 * end opening), leaving `MIDDLE` of the ride between the two. `swap`: the ms where the twin and the title
 * swap.
 *
 * Its speed is its fastest end's: its start (`titleLine`) and where its text ends (the row's
 * title's width, at the size it's drawn). A card opened in place hardly moves its line, its title
 * only grows: its far end moves fast, and there a swap is as unseen.
 *
 * And only where the title is drawn at the twin's size already, give or take `MATCH` device px
 * at its letters' farthest from the point the twin follows (`twinPoint`): the title moves and
 * grows on one progress all the way, so every letter of it goes in a straight line from where it
 * starts to where it lands (as the release had it), and a twin, which keeps its end's size, may
 * only be drawn where its letters are where the title's are. Its size on a stretch of its own
 * between the windows bent every letter's way but its first line's: on a phone the last letter
 * went 4.6 px back and then out past it (card-title-jump).
 */
export function rideWindow(
  g: RideGeometry,
  plan: Map<Part, Track>,
  dir: 'open' | 'close',
  at: 'row' | 'card',
  dpr = 1,
) {
  const track = plan.get('title')!;
  const first = (dir === 'open') === (at === 'row');
  const key = `${dir} ${dpr}`;
  let known = windowsOf.get(plan);
  if (!known) windowsOf.set(plan, (known = new Map()));
  let both = known.get(key);
  if (!both) known.set(key, (both = rideWindows(g, plan, dir, dpr)));
  const span = first ? both.start : both.end;
  const end = track.delay + track.duration;
  return { first, span, swap: first ? track.delay + span : end - span };
}

/**
 * A title's text's width per px of its size, no wider than its field. Its field's width where its
 * text's isn't known, or the row's title wraps (its box is its widest line's, the card's may be
 * wider): as far as its letters can be.
 */
function perPx(g: RideGeometry) {
  const field = (g.field.width * g.rowLine.fs) / g.fieldLine.fs;
  const one = g.rowLine.h < g.rowLine.fs * 2;
  return Math.min(one && g.rowLine.width ? g.rowLine.width : field, field) / g.rowLine.fs;
}

/**
 * How far (px) the letters of a title drawn at the scales `f` are from those of one drawn at
 * `to`'s (a twin at its end's size `fs`), from `twinPoint`: by the part each scale differs, as far
 * as its letters reach, half its text's width across, and its letters' half height (from its
 * ink's middle to their tops and descenders) up and down
 */
const offBy = (g: RideGeometry, f: Frame, to: Frame, fs: number) =>
  Math.hypot(
    Math.abs(f.sx / to.sx - 1) * ((perPx(g) * fs) / 2),
    Math.abs(f.sy / to.sy - 1) * 0.45 * fs,
  );

/**
 * The point of a title's first line `l` a twin follows: its text's middle across, its letters'
 * middle up and down (`eye`). From there a twin's letters are least far from the scaled title's
 * where the two sizes differ a little (half its width either way, not all of it).
 */
export function twinPoint(g: RideGeometry, l: Line) {
  const e = eye(g, l);
  return { x: e.left + (perPx(g) * l.fs) / 2, y: e.y };
}

/** Each plan's windows, once (asked for by `planRide` and each `handover`) */
const windowsOf = new WeakMap<Map<Part, Track>, Map<string, { start: number; end: number }>>();

/** `rideWindow`'s spans at the ride's start and end, ms */
function rideWindows(g: RideGeometry, plan: Map<Part, Track>, dir: 'open' | 'close', dpr: number) {
  const track = plan.get('title')!;
  const start = track.delay;
  const end = track.delay + track.duration;
  const card = plan.get('card')!;
  const per = perPx(g);
  const lineAt = (t: number) => titleLine(g, sample(card, t), sample(track, t));
  const ends = (t: number) => {
    const l = lineAt(t);
    return [l.left, l.left + per * l.fs, eye(g, l).y] as const;
  };
  // How far (device px) the title's letters are from a twin's at its end (its text at rest there,
  // its scales `to` and size `fs`: a close turned back sets off from another size)
  const off = (t: number, to: Frame, fs: number) => offBy(g, sample(track, t), to, fs) * dpr;
  const onRow = { to: titleOnRow(g), fs: g.rowLine.fs };
  const onCard = { to: REST, fs: g.fieldLine.fs };
  const restAt = dir === 'open' ? { start: onRow, end: onCard } : { start: onCard, end: onRow };
  const h = 0.25;
  const speed = (t: number) => {
    const [a, b] = [Math.max(start, t - h), Math.min(end, t + h)];
    const [[l0, r0, y0], [l1, r1, y1]] = [ends(a), ends(b)];
    const dy = y1 - y0;
    return (Math.max(Math.hypot(l1 - l0, dy), Math.hypot(r1 - r0, dy)) / (b - a)) * FRAME;
  };
  // How far its line is from where the ride ends, up or down (its size is its last by then)
  const midEnd = ends(end)[2];
  const left = (t: number) => Math.abs(midEnd - ends(t)[2]);
  // How much of its lines its cut hides (a twin isn't cut: only where the cut is its end's)
  const cut = (t: number) => sample(track, t).clip?.bottom ?? 0;
  const total = track.duration * (1 - MIDDLE);
  const slow = (from: 'start' | 'end') => {
    const at = (span: number) => (from === 'start' ? start + span : end - span);
    const own = cut(at(0));
    const whole = (span: number) =>
      span <= total &&
      Math.abs(cut(at(span)) - own) < 0.5 &&
      off(at(span), restAt[from].to, restAt[from].fs) <= MATCH;
    let span = 0;
    while (whole(span + STEP) && speed(at(span + STEP)) < SLOW) span += STEP;
    // Where it comes to rest, its last half device px at least (up or down) is a twin's, as far
    // as the title's size is the twin's: the scaled title, half a device px off at most, never
    // past where it lands (it rose past its place and settled).
    if (from === 'end') while (whole(span + STEP) && left(at(span)) < RASTER / dpr) span += STEP;
    return Math.max(FRAME / 2, span);
  };
  // Both ends' (the size needs room between them): the shorter keeps its own, up to half of it
  const [a, b] = [slow('start'), slow('end')];
  if (a + b <= total) return { start: a, end: b };
  const fit = (u: number, v: number) => Math.min(u, Math.max(total / 2, total - v));
  return { start: fit(a, b), end: fit(b, a) };
}

/** Where each part of a ride is drawn `t` ms in (to turn it back from there) */
export function drawnAt(ride: Map<Part, Track>, t: number): Map<string, Frame> {
  const out = new Map<string, Frame>();
  for (const [k, track] of ride) out.set(k, sample(track, t));
  return out;
}

/** Where the card's box is drawn (its clip on the screen) for a frame of its `card` track */
export function cardBox(g: RideGeometry, f: Frame): Rect {
  const c = f.clip ?? { top: 0, right: 0, bottom: 0, left: 0, r: 0 };
  return {
    left: g.card.left + f.tx + c.left,
    top: g.card.top + f.ty + c.top,
    width: g.card.width - c.left - c.right,
    height: g.card.height - c.top - c.bottom,
  };
}

/** Where the title's first line is drawn for frames of the card and the title */
export function titleLine(g: RideGeometry, card: Frame, title: Frame): Line {
  const r = g.field;
  const F = g.fieldLine;
  return {
    left: r.left + card.tx + title.tx + title.sx * (F.left - r.left),
    mid: r.top + card.ty + title.ty + title.sy * (F.mid - r.top),
    fs: F.fs * title.sy,
    h: g.rowLine.h,
  };
}

/** Where the card's checkbox is drawn */
export function checkBox(g: RideGeometry, card: Frame, check: Frame): Rect | null {
  if (!g.check) return null;
  const c = g.check.card;
  return {
    left: c.left + card.tx + check.tx,
    top: c.top + card.ty + check.ty,
    width: c.width * check.sx,
    height: c.height * check.sy,
  };
}

/**
 * A hand-over at one end of a ride between the card's scaled title and a twin drawn at that end's
 * own size (card-title-raster): the row's title's twin on the row's end, the card's title's on the
 * card's. A layer whose scale animates is drawn by the compositor from one raster, its letters up
 * to half a device pixel off where the same text sits at rest, its x places quantized: the title
 * rose past its place opening and settled down as the ride ended (card-title-jump). A twin only
 * moves (a translate, no scale, in a layer of its own with nothing animated above it): drawn as
 * text at rest is, pixel for pixel, at its end exactly there (its translate 0).
 *
 * Its window (`rideWindow`): where the title moves slowly, so the swap is where it moves fast and
 * a part of a pixel between the two can't be seen, and only where the title is drawn at the twin's
 * size already (`MATCH`). The twin follows the middle of the title's first line all along
 * (`twinPoint`; its `frames`: from where that is at the track's start to its end, on its curve, as
 * it goes straight in the track's own progress), shown only in its window: one animation, on the
 * compositor.
 *
 * Never both: the twin is drawn its whole window and the card's title not, and they swap on one
 * frame (`swap`), both animations on the title's own time. Faded over each other, two copies of a
 * title drew it heavier where both were there and dimmer where neither was all there, and twice
 * where they weren't on the same place (card-title-flash: a ClearType screen, dark theme).
 */
export function handover(
  g: RideGeometry,
  plan: Map<Part, Track>,
  dir: 'open' | 'close',
  /** The end its twin is at */
  at: 'row' | 'card' = 'row',
  /** Device px per CSS px: its move goes by whole device px */
  dpr = 1,
): Handover | null {
  const track = plan.get('title');
  const card = plan.get('card');
  if (!track || !card || track.duration < SHORTEST) return null;
  const end = track.delay + track.duration;
  const { first, swap: t } = rideWindow(g, plan, dir, at, dpr);
  // (A twin keeps its size: the point it follows goes the scaled title's way, `twinPoint`)
  const line = (t: number) => {
    const f = drawnAt(plan, t);
    return twinPoint(g, titleLine(g, f.get('card')!, f.get('title')!));
  };
  // (Where it's put: its end's line at rest, the row's or the card's; a close turned back sets off
  // from elsewhere)
  const home = twinPoint(g, at === 'row' ? g.rowLine : g.fieldLine);
  const [a, b] = [line(track.delay), line(end)];
  const swap = +((t - track.delay) / track.duration).toFixed(6);
  // Its keyframes, in the title's time (straight, so it swaps on the very offset `titleFade`
  // does): where the swap is, and in its window each moment the line (straight in the curve's
  // progress) crosses a whole device px. A
  // layer moved by a part of a device px is drawn as text at rest a device px over or not, on a
  // knife's edge (rounded its way, a twin a hundredth of a px from its place was drawn a device
  // px off it at 1.5x, and its letters' x places a third of one off at 1.25x): moved by whole
  // device px, it's that text at rest moved, pixel for pixel, and 0 at its own end.
  const ps = track.curve.y(swap);
  const from = { x: (a.x - home.x) * dpr, y: (a.y - home.y) * dpr };
  const by = { x: (b.x - a.x) * dpr, y: (b.y - a.y) * dpr };
  // (Whole device px towards its own end: behind the line setting off, ahead of it coming to
  // rest, so where it swaps with the title it steps on, never back)
  const whole = (p: number) => ({
    x: Math.trunc(from.x + by.x * p) / dpr || 0,
    y: Math.trunc(from.y + by.y * p) / dpr || 0,
  });
  const [lo, hi] = first ? [0, ps] : [ps, 1];
  const steps = new Set<number>();
  for (const k of ['x', 'y'] as const) {
    if (Math.abs(by[k]) < 1e-9) continue;
    const [u, v] = [from[k] + by[k] * lo, from[k] + by[k] * hi];
    for (let n = Math.ceil(Math.min(u, v)); n <= Math.max(u, v); n++) {
      const p = (n - from[k]) / by[k];
      if (p > lo && p < hi) steps.add(p);
    }
  }
  // Stretches of one look each (shown or not, at one place), held where its window starts or
  // ends outside it (out of sight there), a jump between two (two keyframes at one point)
  const when = (p: number) => {
    let [u, v] = [0, 1];
    for (let i = 0; i < 50; i++) {
      const m = (u + v) / 2;
      if (track.curve.y(m) < p) u = m;
      else v = m;
    }
    return v;
  };
  const cuts = [0, ...[...[...steps].map(when), swap].sort((u, v) => u - v), 1];
  const looks: { from: number; to: number; opacity: number; x: number; y: number }[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const [u, v] = [cuts[i - 1]!, cuts[i]!];
    if (v <= u && !(i === cuts.length - 1 && looks.length === 0)) continue;
    const m = (u + v) / 2;
    const look = {
      from: u,
      to: v,
      opacity: (first ? m < swap : m >= swap) ? 1 : 0,
      ...whole(Math.min(hi, Math.max(lo, track.curve.y(m)))),
    };
    const last = looks.at(-1);
    if (last && last.opacity === look.opacity && last.x === look.x && last.y === look.y)
      last.to = v;
    else looks.push(look);
  }
  const frames = looks.flatMap(({ from, to, ...look }) => [
    { offset: from, ...look },
    { offset: to, ...look },
  ]);
  return { delay: track.delay, duration: track.duration, swap, first, frames };
}

export interface Handover {
  /** The title's own time (the plan's), which the twin is played on */
  delay: number;
  duration: number;
  /** Where in it (0–1 of its time) the twin and the card's title swap */
  swap: number;
  /** The twin's is the ride's first stretch (up to `swap`), not its last */
  first: boolean;
  /**
   * The twin's keyframes, in that time, straight (one animation on the compositor: its
   * opacity, and its translate from where it's put, px: the title's first line in its window,
   * in whole device px towards its own end, 0 there)
   */
  frames: { offset: number; opacity: number; x: number; y: number }[];
}

/**
 * The card's title's opacity over its whole track for the hand-overs `hs`, the other way round to
 * their twins' (one animation: two with their fills would cover each other's windows)
 */
export function titleFade(plan: Map<Part, Track>, hs: Handover[]) {
  const track = plan.get('title');
  if (!track || !hs.length) return null;
  // Out of sight from 0 to the first's swap, and from the last's to 1
  const a = hs.find((h) => h.first)?.swap ?? 0;
  const b = hs.find((h) => !h.first)?.swap ?? 1;
  const frames = [
    { offset: 0, opacity: a > 0 ? 0 : 1 },
    ...(a > 0
      ? [
          { offset: a, opacity: 0 },
          { offset: a, opacity: 1 },
        ]
      : []),
    ...(b < 1
      ? [
          { offset: b, opacity: 1 },
          { offset: b, opacity: 0 },
        ]
      : []),
    { offset: 1, opacity: b < 1 ? 0 : 1 },
  ];
  return { delay: track.delay, duration: track.duration, frames };
}

/**
 * Plays a hand-over's twin (`el`, `h`): its opacity and its move, a translate alone, in one
 * animation on the title's time, on the compositor
 */
export function playTwin(el: HTMLElement, h: Handover) {
  return el.animate(
    h.frames.map(({ offset, opacity, x, y }) => ({
      offset,
      opacity,
      transform: `translate(${x}px, ${y}px)`,
    })),
    { delay: h.delay, duration: h.duration, fill: 'both' },
  );
}

/** Plays the card's title's opacity (`field`) for its hand-overs `hs` (`titleFade`) */
export function playTitleFade(field: HTMLElement, plan: Map<Part, Track>, hs: Handover[]) {
  const fade = titleFade(plan, hs);
  return fade
    ? field.animate(fade.frames, { delay: fade.delay, duration: fade.duration, fill: 'both' })
    : null;
}

/** How far (px) the card may be from its box at rest where its own shadow is drawn (`restWindow`) */
export const REST_NEAR = 0.5;
/** The shortest cross-fade of the card's shadows, ms: two frames (`restWindow`) */
const REST_SHORTEST = 2 * FRAME;

/**
 * Where the card's own shadow and its stand-in's (a drop-shadow under a surface cut as the card
 * is, grow-shadow.ts) cross-fade at the ride's end at rest (the open's end, the close's start
 * from the card at rest), 0–1 of the card's track: as long as the card is drawn within
 * `REST_NEAR` px of its box at rest (its move and its cut), up to half of the ride. The two
 * shadows aren't drawn alike (a drop-shadow on a shape cut as the card is, its top highlight a
 * line above it; the card's box-shadow, its highlight inside): swapped where the ride ended, the
 * card's top row went 6/255 brighter and a band 12 px above it showed (dark, 1x). A copy of the
 * card's own shadow, on a box of its own at rest, fades in as the stand-in fades out (opacities,
 * on the compositor); the card's own takes over from that copy, pixel for pixel. Null where that
 * end isn't the card at rest (a close turned back midway).
 */
export function restWindow(plan: Map<Part, Track>, dir: 'open' | 'close') {
  const card = plan.get('card');
  if (!card || card.duration <= 0) return null;
  const end = card.delay + card.duration;
  const off = (f: Frame) =>
    Math.max(
      Math.abs(f.tx),
      Math.abs(f.ty),
      Math.abs(f.sx - 1) * 1000,
      Math.abs(f.sy - 1) * 1000,
      f.clip ? Math.max(f.clip.top, f.clip.right, f.clip.bottom, f.clip.left) : 0,
    );
  const at = dir === 'open' ? end : card.delay;
  if (off(sample(card, at)) > 1e-3) return null;
  const inward = dir === 'open' ? -1 : 1;
  // (Two frames at least: a quicker cross-fade is a step)
  let span = Math.min(REST_SHORTEST, card.duration / 2);
  while (
    span + STEP <= card.duration / 2 &&
    off(sample(card, at + inward * (span + STEP))) <= REST_NEAR
  )
    span += STEP;
  const s = span / card.duration;
  return {
    delay: card.delay,
    duration: card.duration,
    /** 0–1 of the card's time: the cross-fade's other end (its end at rest is 1 opening, 0 closing) */
    from: dir === 'open' ? 1 - s : s,
  };
}

/**
 * The cross-fade of `restWindow` `w`: the copy of the card's own shadow out of sight but in its
 * window, in over it to its end at rest (the open's end, the close's start); the stand-in's the
 * other way. Opacities, straight between its keyframes, on the card's time.
 */
export function restFade(w: NonNullable<ReturnType<typeof restWindow>>, dir: 'open' | 'close') {
  const ramp = (atRest: number) =>
    dir === 'close'
      ? [
          { offset: 0, opacity: atRest },
          { offset: w.from, opacity: 1 - atRest },
          { offset: 1, opacity: 1 - atRest },
        ]
      : [
          { offset: 0, opacity: 1 - atRest },
          { offset: w.from, opacity: 1 - atRest },
          { offset: 1, opacity: atRest },
        ];
  return { copy: ramp(1), stand: ramp(0) };
}

/** Plays `restFade` on the copy (`copy`, where the card has a shadow) and the stand-in (`stand`) */
export function playRestFade(
  copy: HTMLElement | null,
  stand: HTMLElement,
  w: NonNullable<ReturnType<typeof restWindow>>,
  dir: 'open' | 'close',
) {
  const f = restFade(w, dir);
  const timing = { delay: w.delay, duration: w.duration, fill: 'both' as const };
  return [...(copy ? [copy.animate(f.copy, timing)] : []), stand.animate(f.stand, timing)];
}
