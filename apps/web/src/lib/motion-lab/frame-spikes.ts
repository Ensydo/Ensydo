/**
 * card-frames.spec.ts's check of a card's frames (e2e-motion): the mean brightness of the card's
 * box on every frame the compositor sent, and the frames among them that flash (one frame standing
 * out from a steady stretch). Here, not in the spec, so it has unit tests (frame-spikes.test.ts).
 */

/** How far (of 255) one frame may stand out from the two around it */
export const SPIKE = 12;
/** …while those two are this close to each other (a steady stretch, not a change under way) */
export const STEADY = 4;
/**
 * …and this close in time, in ms: a frame between them stands for a moment of the screen (a flash),
 * not for a whole stretch of the motion. The emulator sends a frame every 70–450 ms, so a single
 * frame halfway through an opening (the page shaded, the card on its way) sat between the row and
 * the open card, both as bright, and read as a dark flash on every run (t77mdMut).
 * There the layers and card-surface.spec.ts tell an empty card.
 */
export const MOMENT = 120;

/**
 * Frames that stand out from both around them, which are steady: the two match, and on one side at
 * least the frame beyond matches too (or there's none). Two that only match each other can be the
 * two slopes of a dip the motion makes on purpose (the page's shade easing out as a card closes)
 * caught on a frame either side of its bottom: 240 → 236 → 223 → 236 → 243 in Brave on the
 * emulator (phone-note's switch, wgvITO09).
 */
export function spikes(lumas: { t: number; l: number }[]) {
  const out: { i: number; t: number; from: number; at: number; to: number; around: string }[] = [];
  const level = (k: number, l: number) => !lumas[k] || Math.abs(lumas[k].l - l) <= STEADY;
  /**
   * Whether the slope on one side (its two frames, `near` next to `i` and `far` beyond) runs on
   * to frame i: then it's the bottom (or top) of a dip the motion makes, not a frame on its own.
   * A busy runner draws few frames, so a dip easing out unevenly showed as 227 → 225 → 212.5 →
   * 225 → 236: steady on the left, and the right's slope ends at 213.5 (phone-upcoming-up's Back
   * in release 0.622.0, w7KCMvKf).
   */
  const trend = (i: number, near: number, far: number) => {
    const [n, f] = [lumas[near], lumas[far]];
    if (!n || !f || n.t === f.t || Math.abs(n.t - f.t) > MOMENT) return false;
    const at = n.l + ((n.l - f.l) * (lumas[i]!.t - n.t)) / (n.t - f.t);
    return Math.abs(at - lumas[i]!.l) < SPIKE / 2;
  };
  for (let i = 1; i < lumas.length - 1; i++) {
    const [a, b, c] = [lumas[i - 1]!.l, lumas[i]!.l, lumas[i + 1]!.l];
    const apart = lumas[i + 1]!.t - lumas[i - 1]!.t;
    if (
      apart <= MOMENT &&
      Math.abs(a - c) <= STEADY &&
      Math.abs(b - (a + c) / 2) >= SPIKE &&
      (level(i - 2, a) || level(i + 2, c)) &&
      !trend(i, i - 1, i - 2) &&
      !trend(i, i + 1, i + 2)
    )
      out.push({
        i,
        t: lumas[i]!.t,
        from: a,
        at: b,
        to: c,
        // (The frames around it, in the log: CI keeps no files.)
        around: lumas
          .slice(Math.max(0, i - 3), i + 4)
          .map((x) => `${x.t}:${x.l}`)
          .join(' '),
      });
  }
  return out;
}

/**
 * Whether a spike's frame is only a moment of a motion under way: the frames around it are two
 * different pictures that happen to be as bright. `aside`: how far the frame's picture is from the
 * one before and the one after (mean difference per pixel, 0-255); `across`: those two from each
 * other. After a flash the screen is back to what it was, so `across` is next to nothing beside
 * `aside`; here it's at least half of it. Two on 27 Dec (xDzlhfj8): the + growing into the new
 * task's card, small and blue, then large and pale (38 and 25 aside, 25 across), and the page
 * shaded a frame before a menu covered it (16 and 18 aside, 13 across).
 */
export function underWay(aside: [number, number], across: number) {
  return across >= Math.min(...aside) / 2;
}
