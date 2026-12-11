/** How much of the screen a half-open bottom sheet covers (at most; less when it holds less) */
export const SHEET_HALF = 0.62;
/** A notebook's note (1Gbh2nbZ) opens up to three quarters high, less when it's short (oZtyoQIa) */
export const SHEET_NOTE = 0.75;

/** Waiting for the next bottom sheet to start rising (`onSheetRise`) */
const rising = new Set<() => void>();

/** Runs `fn` once, as the next bottom sheet starts to rise (its shade with it); returns a cancel */
export function onSheetRise(fn: () => void): () => void {
  rising.add(fn);
  return () => void rising.delete(fn);
}

/** A bottom sheet starts to rise: for `onSheetRise` */
export function sheetRises() {
  for (const fn of [...rising]) {
    rising.delete(fn);
    fn();
  }
}

/** px/ms: faster than this on letting go of a dragged sheet is a flick */
export const SHEET_FLICK = 0.4;
/** The longest a let-go sheet takes to settle (ms) */
const SHEET_SLOW = 300;

/** A finger's last moves while dragging a sheet: kept for the last ~100 ms (`track`) */
export type DragSamples = { t: number; y: number }[];

/** Adds a move to `samples`, dropping those older than 100 ms (keeping two) */
export function track(samples: DragSamples, t: number, y: number) {
  samples.push({ t, y });
  while (samples.length > 2 && t - samples[0]!.t > 100) samples.shift();
}

/** The finger's speed (px/ms, + is down) as it let go at `at`: none when held still before */
export function letGoSpeed(samples: DragSamples, at: number) {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || at - last.t > 80 || last.t === first.t) return 0;
  return (last.y - first.y) / (last.t - first.t);
}

/**
 * Where a let-go sheet goes and how long it takes: `y` is how far it's pushed down from fully
 * open, `points` where it can rest from the top, the last being closed (its height). A flick goes
 * on to the next place in its direction; a slow drag to the nearest, where closing wins from 30%
 * of the way down from the lowest open place.
 */
export function settleSheet(y: number, v: number, points: number[]) {
  const height = points.at(-1)!;
  let to: number;
  if (Math.abs(v) > SHEET_FLICK) {
    to =
      v > 0
        ? (points.find((p) => p > y + 1) ?? height)
        : ([...points].reverse().find((p) => p < y - 1) ?? 0);
  } else {
    const lowest = points.at(-2)!;
    if (y > lowest + (height - lowest) * 0.3) to = height;
    else to = points.slice(0, -1).reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a));
  }
  const ms = Math.round(
    Math.min(
      SHEET_SLOW,
      Math.max(200, Math.abs(v) > 0.05 ? (Math.abs(to - y) / Math.abs(v)) * 2 : SHEET_SLOW),
    ),
  );
  return { to, ms, closes: to >= height };
}
