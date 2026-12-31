/**
 * How Today's routine circles are laid out (TodayRoutines), as the Android app has them
 * (RoutineCircles.kt, CircleNames.kt): how far apart they stand, their steady order, and their
 * names on up to two lines.
 */

/** The least and the most room a circle takes in the row, with the gap after it (px) */
const PITCH = 64;
const WIDE_PITCH = 84;
/** The room a long word may make them take (Inter is wider than the phone's Roboto) */
const WORD_PITCH = 92;
/** The gap between two circles' cells */
export const CIRCLE_GAP = 2;
/** The chevron after a name: an icon as wide as the letters are high (size-3) */
const CHEVRON = 12;
const LINES = 2;

/** How wide a text is drawn (px) */
type Measure = (text: string) => number;

/**
 * How far apart the circles stand: `count` that fit in `width` share it, from `least` up to `most`;
 * more than fit stand wide enough that the last one in sight is cut in half, which says that there
 * are more. `inset`: the row's, at either end.
 */
export function circlePitch(
  width: number,
  count: number,
  least = PITCH,
  most = WIDE_PITCH,
  inset = 0,
): number {
  const room = width - inset;
  if (least * count - CIRCLE_GAP + inset <= room)
    return Math.max(least, Math.min(most, (room - inset + CIRCLE_GAP) / Math.max(1, count)));
  const whole = Math.max(1, Math.trunc(room / least - 0.5));
  return room / (whole + 0.5);
}

/** Further apart when a long word needs it ("Zähneputzen" stays whole); one too long even for the
 * widest circle doesn't count, it's broken anyway */
export function leastPitch(names: readonly string[], measure: Measure): number {
  let least = PITCH;
  for (const name of names) {
    const words = name.split(/\s+/);
    words.forEach((word, i) => {
      const w = Math.ceil(measure(word)) + (i === words.length - 1 ? CHEVRON : 0) + CIRCLE_GAP;
      if (w <= WORD_PITCH) least = Math.max(least, w);
    });
  }
  return least;
}

/** How many lines `name` with its chevron takes in `width`, a word too long for one broken */
function linesOf(name: string, width: number, measure: Measure): number {
  const words = name.split(/\s+/);
  const space = measure(' ');
  let lines = 1;
  let at = 0;
  words.forEach((word, i) => {
    const w = measure(word) + (i === words.length - 1 ? CHEVRON : 0);
    if (at && at + space + w <= width) at += space + w;
    else {
      if (at) lines++;
      const more = Math.max(0, Math.ceil(w / width) - 1);
      lines += more;
      at = w - more * width;
    }
  });
  return lines;
}

/** How many lines `name` takes under its circle, two at most */
export const circleLines = (name: string, width: number, measure: Measure) =>
  Math.min(LINES, linesOf(name, width, measure));

/** `name` as it stands under its circle: whole, or cut with an ellipsis so that it and the chevron
 * after it stay on two lines (the browser's own ellipsis would take the chevron with it) */
export function circleName(name: string, width: number, measure: Measure): string {
  if (linesOf(name, width, measure) <= LINES) return name;
  // (By letters, never half an emoji.)
  const letters = [...name];
  const cut = (n: number) => `${letters.slice(0, n).join('').trimEnd()}…`;
  let fits = 0;
  let over = letters.length;
  while (over - fits > 1) {
    const mid = (fits + over) >> 1;
    if (linesOf(cut(mid), width, measure) <= LINES) fits = mid;
    else over = mid;
  }
  return cut(fits);
}

/**
 * `now` with those of `before` in their old order, and each new one after the one it comes after:
 * the ones done today go last, but a circle doesn't move away under the finger that ticked it.
 * `dropped`: beside which one + was let go for it. It stands there then: what's shown can be in
 * another order than what's stored, so its place there doesn't say.
 */
export function steadyOrder<T extends { id: string }>(
  before: readonly string[],
  now: readonly T[],
  dropped: (item: T) => { routine: string; before: boolean } | null = () => null,
): T[] {
  const byId = new Map(now.map((r) => [r.id, r]));
  const out = before.flatMap((id) => byId.get(id) ?? []);
  const old = new Set(before);
  now.forEach((r, i) => {
    if (old.has(r.id)) return;
    const by = dropped(r);
    const beside = by ? out.findIndex((x) => x.id === by.routine) : -1;
    const at =
      by && beside >= 0 ? beside + (by.before ? 0 : 1) : i ? out.indexOf(now[i - 1]!) + 1 : 0;
    out.splice(at, 0, r);
  });
  return out;
}
