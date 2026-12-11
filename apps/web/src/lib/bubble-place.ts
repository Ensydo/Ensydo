/** Where a bubble pointing at something goes (TipBubble, GuideBubble) */
export interface BubblePlace {
  left: number;
  top: number;
  /** The point's x inside the bubble; -1: no point (nothing to point at) */
  arrow: number;
  /** Below what it points at (no room above) */
  below: boolean;
  /** Narrower than it is, to fit beside what it mustn't cover (`avoid`) */
  width?: number;
}

/** The part of the window that can be seen: without an on-screen keyboard over it (CSS px) */
export interface SeenArea {
  top: number;
  bottom: number;
  width: number;
}

/** Chromium's VirtualKeyboard API (not in TypeScript's DOM types yet) */
type VirtualKeyboard = { overlaysContent: boolean; boundingRect: DOMRect };

/**
 * What can be seen of the window now. With `interactive-widget=resizes-content` (app.html) the
 * keyboard makes the window shorter by itself, but not while something lets it overlay the page
 * (keyboard.svelte.ts `primeKeyboard`, a new task's card) or where the browser ignores that: then
 * the visual viewport, or the keyboard's own rect, says where it starts (X6hx668Y).
 */
export function seenArea(): SeenArea {
  const vv = window.visualViewport;
  let top = vv ? Math.max(0, vv.offsetTop) : 0;
  let bottom = vv ? Math.min(innerHeight, vv.offsetTop + vv.height) : innerHeight;
  const k = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboard }).virtualKeyboard;
  if (k?.overlaysContent && k.boundingRect.height > 0) bottom = Math.min(bottom, k.boundingRect.y);
  if (bottom - top < 40) [top, bottom] = [0, innerHeight];
  return { top, bottom, width: innerWidth };
}

/**
 * Above the anchor `r`, centred on it and kept `margin` inside what can be seen (`area`); below it
 * when there's no room above (or `preferBelow` and there's room). No anchor: low in the middle,
 * without a point. Null: the anchor can't be seen (under the keyboard, scrolled off), so a bubble
 * pointing at it would point at nothing.
 */
export function placeBubble(
  r: { top: number; bottom: number; left: number; width: number } | null,
  w: number,
  h: number,
  area: SeenArea,
  margin = 12,
  /** Below what it points at when there's room (above would cover what matters, e.g. a title) */
  preferBelow = false,
  /** What it mustn't cover (a note with its Undo): it goes beside, narrower if it has to */
  avoid: Box[] = [],
): BubblePlace | null {
  const { top: areaTop, bottom: areaBottom, width: vw } = area;
  if (!r)
    return {
      left: Math.round((vw - w) / 2),
      top: Math.round(Math.max(areaTop + margin, areaTop + (areaBottom - areaTop) * 0.7 - h)),
      arrow: -1,
      below: false,
    };
  if (r.bottom <= areaTop || r.top >= areaBottom) return null;
  const mid = r.left + r.width / 2;
  const left = Math.round(Math.min(Math.max(mid - w / 2, margin), vw - w - margin));
  const roomBelow = r.bottom + margin + h <= areaBottom - margin;
  const roomAbove = r.top - h - margin >= areaTop + margin;
  const below = (preferBelow && roomBelow) || (!roomAbove && roomBelow);
  const top = Math.round(
    Math.min(
      Math.max(below ? r.bottom + margin : r.top - h - margin, areaTop + margin),
      areaBottom - h - margin,
    ),
  );
  const at: BubblePlace = {
    left,
    top,
    arrow: Math.round(Math.min(Math.max(mid - left, 16), w - 16)),
    below,
  };
  return clear(at, mid, w, h, avoid, vw, margin);
}

/** A rect on screen (a DOMRect will do) */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A bubble this narrow still reads (a few words a line) */
export const MIN_WIDTH = 200;

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The bubble at `at` moved beside what it would cover, on the side with room, narrower if it has
 * to (not under MIN_WIDTH: then it stays where it is), its point still at `mid`.
 */
function clear(
  at: BubblePlace,
  mid: number,
  w: number,
  h: number,
  avoid: Box[],
  vw: number,
  margin: number,
): BubblePlace {
  const box = (left: number, width: number) => ({
    left,
    top: at.top,
    right: left + width,
    bottom: at.top + h,
  });
  const hit = avoid.find((b) => overlaps(box(at.left, w), b));
  if (!hit) return at;
  // Right of it, then left of it; each with the point still over the anchor.
  const rightLeft = hit.right + margin;
  const leftLeft = Math.max(margin, hit.left - margin - w);
  const sides = [
    { left: rightLeft, width: Math.min(w, vw - margin - rightLeft) },
    { left: leftLeft, width: Math.min(w, hit.left - margin - leftLeft) },
  ];
  for (const s of sides) {
    if (s.width < MIN_WIDTH || mid < s.left + 16 || mid > s.left + s.width - 16) continue;
    if (avoid.some((b) => overlaps(box(s.left, s.width), b))) continue;
    const left = Math.round(s.left);
    const width = Math.round(s.width);
    return {
      ...at,
      left,
      arrow: Math.round(mid - left),
      ...(width < w ? { width } : {}),
    };
  }
  return at;
}
