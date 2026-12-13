/**
 * The task card's morph between card and full screen (FloatTaskCard `toFull`/`toCard`, and its
 * drag): laid out full screen, cut to the card's box at 0 and to nothing at 1, its content moved so
 * it stays where the card had it, its grip moved to its full-screen place, its shadow fading as it
 * nears full screen on phones. Pure, so the frames at 0 and 1 and the path between are unit tests.
 */
import { CURVES, REST, type Frame, type Track } from './plan';

export interface MorphBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface MorphGeometry {
  /** The card's box (where it rests) */
  card: MorphBox;
  /** The full-screen box it's laid out in, its corners and its content's paddings there */
  full: MorphBox & { radius: number; padTop: number; padBottom: number };
  /** The card's corners and paddings */
  radius: number;
  padTop: number;
  padBottom: number;
  /** The grip's move full screen, px (FloatTaskCard `gripFull`) */
  gripFull: number;
  /** Phones: its shadow fades out on the way to full screen */
  phone: boolean;
  /**
   * Cut by moves only, no clip-path (phones, full screen the whole screen: jlmcOMlQ). The card
   * clips what it holds at its top edge (`overflow: clip`), moved down to where the card's top
   * is; a box in it as tall (`cut`, FloatTaskCard's `[data-float-cut]`) clips at its bottom edge,
   * moved up to where the card's bottom is; its content is moved back as much. Its surface is drawn by a
   * stand-in of two boxes that do the same for its top and its bottom edge (`surface`, `inner`),
   * and its shadow by a box of the card's size moved and stretched to the card's box (`shade`).
   * Every frame is then a move the compositor plays from layers drawn once: a clip-path's mask is
   * drawn again on every frame of a full screen, and a Galaxy S23 dropped a third to half of
   * the frames of 120 Hz.
   */
  moves?: boolean;
  /**
   * How far its text's scroll was pulled back as it was laid out full screen (px, 0 when it
   * wasn't): scrolled to its end, the taller scroller can't scroll as far. Its content moves up
   * that much more at 0 so its text stays where the card had it, the reply field and bottom row
   * at the card's bottom, and the card grows upwards over it (Crm7Wu2r; it jumped, z3SpbGtv).
   */
  scrolled?: number;
  /**
   * How soon the status bar's strip above the grip goes on the way to the card: gone by this share
   * of the way (1, or left out: evenly along it). A drag that makes it the card reads as a
   * minimize when that strip is gone at once.
   */
  stripBy?: number;
  /** As `stripBy`, the card's sides and corners: there by this share of the way (eased) */
  shapeBy?: number;
}

/** At `q` of the way to the card (0 full screen, 1 the card), how far along a part that's there by `by` is */
function soon(q: number, by: number | undefined, ease = false) {
  if (by === undefined || by >= 1) return q;
  const x = Math.min(1, Math.max(0, q / by));
  return ease ? 1 - (1 - x) * (1 - x) : x;
}

export const MORPH_PARTS = [
  'card',
  'shade',
  'surface',
  'inner',
  'cut',
  'body',
  'foot',
  'grip',
  'band',
  'scrollCut',
  'scrollIn',
  'stick',
] as const;
export type MorphPart = (typeof MORPH_PARTS)[number];

/**
 * Each part at `p` between card (0) and full screen (1), the whole moved down `t` px.
 *
 * The card itself never moves: `t` is in its clip (and its content's move). Moved by a `translate`
 * and cut by a clip, two animations on one element, Chrome drew the clip a frame behind the move:
 * shrinking from a full screen pulled down, the card's surface showed a frame or two up to ~35 px
 * above where it was going, over the rows there (a recording, hBvJP1vi).
 */
export function morphAt(g: MorphGeometry, p: number, t: number): Record<MorphPart, Frame> {
  const q = 1 - p;
  const C = g.card;
  const F = g.full;
  // (The strip over the grip and the card's sides and corners can go sooner than the rest.)
  const u = soon(q, g.stripBy);
  const w = soon(q, g.shapeBy, true);
  // (Past its box where it's moved: a clip can reach out, the box is laid out on the screen.)
  const clip = {
    top: Math.max(0, (C.top - F.top) * q) + t,
    right: Math.max(0, (F.left + F.width - (C.left + C.width)) * w),
    bottom: Math.max(0, (F.top + F.height - (C.top + C.height)) * q) - t,
    left: Math.max(0, (C.left - F.left) * w),
    r: g.radius + (F.radius - g.radius) * (1 - w),
  };
  // The content's top: the card's padding below its top, F's padding below F's.
  const a = C.top + g.padTop - (F.top + F.padTop);
  const footGap = C.top + C.height - g.padBottom - (F.top + F.height - F.padBottom);
  const d = g.scrolled ?? 0;
  // The padding's share of `a` gone at `u` rather than `q` (its bottom row, in it, moved back).
  const lift = (g.padTop - F.padTop) * (u - q);
  if (g.moves) {
    // The card's box laid out full screen, moved so its top edge is the cut's top; the box in it
    // as tall moved so its bottom edge is the cut's bottom; what they hold moved back as much.
    const cw = F.width - clip.left - clip.right;
    const h = F.height - clip.top - clip.bottom;
    return {
      card: { ...REST, ty: clip.top + 0 },
      cut: { ...REST, ty: -clip.bottom - clip.top + 0 },
      // (Laid out on F, scaled from its top left: its left edge the cut's, its width the cut's.)
      surface: { ...REST, tx: clip.left, ty: clip.top, sx: cw / F.width },
      // (In `surface`: its bottom edge the cut's.)
      inner: { ...REST, ty: -clip.bottom - clip.top + 0 },
      // (Laid out on C, scaled from its top left onto the cut's box.)
      shade: {
        ...REST,
        tx: F.left + clip.left - C.left,
        ty: F.top + clip.top - C.top,
        sx: cw / C.width,
        sy: h / C.height,
        opacity: g.phone ? q : 1,
      },
      body: { ...REST, ty: (a - d) * q + lift + t + clip.bottom + 0 },
      foot: { ...REST, ty: (footGap - a + d) * q - lift + 0 },
      grip: { ...REST, ty: g.gripFull * (1 - u) },
      // (A band drawn on the stand-in, under the bottom row: in `inner`, its top as far above
      // inner's bottom edge as the row's above the card's, which goes from the card's padding to
      // full screen's: FloatTaskCard `standInBand`.)
      band: { ...REST, ty: -(1 - q) * (F.padBottom - g.padBottom) + 0 },
      // What scrolls is cut at the bottom row's bottom edge, where that is (TaskDetail
      // `data-scroll-cut`, moved with the row; the scroller in it moved back as much): nothing it
      // holds shows below the row, without a cover there in the card.
      scrollCut: { ...REST, ty: (footGap - a + d) * q - lift + 0 },
      scrollIn: { ...REST, ty: -((footGap - a + d) * q - lift) + 0 },
      // The title stuck at the top of what scrolls (stick-title.ts) stays at the card's content
      // top: what scrolls moves up by its pulled-back scroll, it doesn't (it took it out of
      // sight above the card's top mid-way).
      stick: { ...REST, ty: d * q + 0 },
    };
  }
  const card: Frame = { ...REST, clip };
  return {
    inner: REST,
    cut: REST,
    card,
    surface: card,
    shade: { ...REST, opacity: g.phone ? q : 1 },
    // (Its grip and bottom row are in it: they move with it.)
    body: { ...REST, ty: (a - d) * q + lift + t + 0 },
    foot: { ...REST, ty: (footGap - a + d) * q - lift + 0 },
    grip: { ...REST, ty: g.gripFull * (1 - u) },
    band: REST,
    scrollCut: REST,
    scrollIn: REST,
    stick: { ...REST, ty: d * q + 0 },
  };
}

/**
 * The morph's tracks from (`p0`, `t0`), a drag's or where another morph has it, to card (0) or
 * full screen (1), at rest vertically
 */
export function planMorph(
  g: MorphGeometry,
  from: { p: number; t: number },
  to: 0 | 1,
  duration: number,
): Map<MorphPart, Track> {
  const a = morphAt(g, from.p, from.t);
  const b = morphAt(g, to, 0);
  const out = new Map<MorphPart, Track>();
  for (const k of MORPH_PARTS)
    out.set(k, {
      key: k,
      // (Its ends aren't rest: the card's clip, the grip's place. What it lands on is written under it.)
      kind: 'pose',
      from: a[k],
      to: b[k],
      duration,
      delay: 0,
      curve: CURVES.sheet,
    });
  return out;
}
