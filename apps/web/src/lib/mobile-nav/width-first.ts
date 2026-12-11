import type { Shape } from '#lib/bar-motion.svelte.js';

/**
 * A card that comes straight up out of the bar (qAzRdl9g: "it animates
 * slightly from the left too"): with + beside the pill the card is wider than the pill, so a
 * plain morph swept its right edge over + all the way up, and the card seemed to come in from the
 * left. `widthFirst` takes the sideways part in the first moments (while the items are still
 * fading in), then the card only rises, on the very same curve: the curve is split where the width
 * is reached, so the top edge moves exactly as before.
 */

/** A point on a CSS cubic-bezier easing: the parameter `s` gives its time `x` and progress `y` */
const point = (p1: number, p2: number, s: number) =>
  3 * (1 - s) * (1 - s) * s * p1 + 3 * (1 - s) * s * s * p2 + s * s * s;

const css = (a: number, b: number, c: number, d: number) => {
  const n = (v: number) => +v.toFixed(5);
  // (A CSS timing function's x stay within 0–1)
  const x = (v: number) => n(Math.min(1, Math.max(0, v)));
  return `cubic-bezier(${x(a)}, ${n(b)}, ${x(c)}, ${n(d)})`;
};

/**
 * `cubic-bezier(x1, y1, x2, y2)` cut in two at time `at` (0–1): where it is then (`y`) and the two
 * halves as easings of their own, so keyframes at 0, `at` and 1 with those easings play the curve
 * exactly as the whole one does (de Casteljau, each half scaled to its own 0–1).
 */
export function splitBezier(x1: number, y1: number, x2: number, y2: number, at: number) {
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 50; i++) {
    const s = (lo + hi) / 2;
    if (point(x1, x2, s) < at) lo = s;
    else hi = s;
  }
  const s = (lo + hi) / 2;
  const lerp = (a: number, b: number) => a + (b - a) * s;
  // The control polygon's points, cut at s
  const [ax, ay] = [lerp(0, x1), lerp(0, y1)];
  const [bx, by] = [lerp(x1, x2), lerp(y1, y2)];
  const [cx, cy] = [lerp(x2, 1), lerp(y2, 1)];
  const [dx, dy] = [lerp(ax, bx), lerp(ay, by)];
  const [ex, ey] = [lerp(bx, cx), lerp(by, cy)];
  const [qx, qy] = [lerp(dx, ex), lerp(dy, ey)];
  return {
    y: qy,
    first: css(ax / qx, ay / qy, dx / qx, dy / qy),
    second: css(
      (ex - qx) / (1 - qx),
      (ey - qy) / (1 - qy),
      (cx - qx) / (1 - qx),
      (cy - qy) / (1 - qy),
    ),
  };
}

/** A shape of the morph, where it is at `offset`, and the easing on to the next */
export type Step = { shape: Shape; offset: number; easing: string };

/**
 * The morph from `from` to `to` on `easing` (a CSS cubic-bezier), its sides (l, r) reached by time
 * `by` (0–1) while its top, bottom and corners keep the whole curve. One step to `to` when the
 * sides don't move.
 */
export function widthFirst(from: Shape, to: Shape, easing: string, by: number): Step[] {
  const n = easing.match(/-?[\d.]+/g)?.map(Number);
  if ((from.l === to.l && from.r === to.r) || !n || n.length !== 4 || by <= 0 || by >= 1)
    return [
      { shape: from, offset: 0, easing },
      { shape: to, offset: 1, easing },
    ];
  const cut = splitBezier(n[0]!, n[1]!, n[2]!, n[3]!, by);
  // (A curve that stands at its start or end there can't be cut into easings: played whole)
  if (!(cut.y > 1e-6 && cut.y < 1 - 1e-6))
    return [
      { shape: from, offset: 0, easing },
      { shape: to, offset: 1, easing },
    ];
  const along = (a: number, b: number) => a + (b - a) * cut.y;
  const mid: Shape = {
    t: along(from.t, to.t),
    b: along(from.b, to.b),
    radius: along(from.radius, to.radius),
    l: to.l,
    r: to.r,
  };
  return [
    { shape: from, offset: 0, easing: cut.first },
    { shape: mid, offset: by, easing: cut.second },
    { shape: to, offset: 1, easing: 'linear' },
  ];
}
