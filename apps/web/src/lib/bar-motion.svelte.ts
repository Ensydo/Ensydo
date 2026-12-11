/**
 * How the phone's bar moves: the surface takes the box it needs at once and a clip
 * (`clip-path: inset(… round …)`) goes from the pill's shape to the card's; Undo's ends are
 * uncovered by clips on the same timing (docs/motion.md: only transform, opacity and clip per
 * frame).
 */
/** A shape around the bar: how far it reaches past the bar's box on each side (px), its corners */
export interface Shape {
  t: number;
  r: number;
  b: number;
  l: number;
  radius: number;
}

/** The box that holds both shapes */
export const union = (a: Shape, b: Shape): Shape => ({
  t: Math.max(a.t, b.t),
  r: Math.max(a.r, b.r),
  b: Math.max(a.b, b.b),
  l: Math.max(a.l, b.l),
  radius: 0,
});

/** `shape` as a clip of an element laid out as `box` (inset by `edge` px all round) */
export const clipOf = (shape: Shape, box: Shape, edge = 0) =>
  `inset(${box.t - shape.t + edge}px ${box.r - shape.r + edge}px ${box.b - shape.b + edge}px ${
    box.l - shape.l + edge
  }px round ${Math.max(0, shape.radius - edge)}px)`;

/** The shape an element laid out as `box` shows now, from its clip (`clipOf`'s inverse) */
export function shapeOf(el: Element, box: Shape, edge = 0): Shape | null {
  const m = getComputedStyle(el).clipPath.match(
    /inset\(([-+\d.eE]+)px(?: ([-+\d.eE]+)px)?(?: ([-+\d.eE]+)px)?(?: ([-+\d.eE]+)px)?(?: round ([-+\d.eE]+)px)?/,
  );
  if (!m) return null;
  const [t, r = t, b = t, l = r] = m.slice(1, 5).map((v) => (v === undefined ? undefined : +v)) as [
    number,
    number?,
    number?,
    number?,
  ];
  return {
    t: box.t - t + edge,
    r: box.r - r! + edge,
    b: box.b - b! + edge,
    l: box.l - l! + edge,
    radius: +(m[5] ?? 0) + edge,
  };
}
