/**
 * A tip put away without Got it (a tap elsewhere, Escape, its button gone) is snoozed, not seen
 * (https://app.ensydo.com/t/Ua8ycKE5): it shows again on a later start, up to
 * `SNOOZES` more times, and only then counts as seen. A stray tap no longer loses it for good.
 */
export const SNOOZES = 2;

/** The snooze counts after `id` was put away once more, and whether it now counts as seen. */
export function snooze(
  counts: Record<string, number>,
  id: string,
): { counts: Record<string, number>; seen: boolean } {
  const n = (counts[id] ?? 0) + 1;
  if (n > SNOOZES) {
    const { [id]: _, ...rest } = counts;
    return { counts: rest, seen: true };
  }
  return { counts: { ...counts, [id]: n }, seen: false };
}
