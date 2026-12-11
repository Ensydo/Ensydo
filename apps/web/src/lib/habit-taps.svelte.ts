import { SvelteMap } from 'svelte/reactivity';
import type { CheckinChange } from './habits.js';
import type { Habit } from './tasks.js';

type Tap = { readonly date: string; readonly change: CheckinChange };

/**
 * Check-ins tapped on this device whose edit isn't back yet, by habit ID, oldest first (RB30etuU).
 * A tap is drawn in its own frame from here: the stored habit shows it only once the edit's turn
 * in the queue came, it was written and read back, which on a busy phone or behind a pulled
 * sync page is many frames later. Each goes once its edit is done (`data.edit` resolves after the
 * read that shows it, so nothing flickers back) or failed (the stored count shows again; the edit
 * says it wasn't saved).
 */
const sent = new SvelteMap<string, readonly Tap[]>();

/** A check-in about to be sent: shown at once. Call what it returns once its edit is done. */
export function tapped(id: string, date: string, change: CheckinChange): () => void {
  const tap: Tap = { date, change };
  sent.set(id, [...(sent.get(id) ?? []), tap]);
  return () => {
    const left = (sent.get(id) ?? []).filter((t) => t !== tap);
    if (left.length) sent.set(id, left);
    else sent.delete(id);
  };
}

/** The stored habit a shown one was made from */
const baseOf = new WeakMap<Habit, Habit>();
/** The shown habit made last from a stored one, and from which taps */
const made = new WeakMap<Habit, { taps: readonly Tap[]; habit: Habit }>();

/**
 * The habit as the user's taps left it: each day they tapped as the newest tap sent it, until the
 * stored habit has it. The same object while nothing changed (derived values downstream stay put),
 * and the habit itself when nothing of it is on its way. Taking a shown one again is fine.
 */
export function withTaps(habit: Habit): Habit {
  const h = baseOf.get(habit) ?? habit;
  const taps = sent.get(h.id);
  if (!taps) return h;
  const was = made.get(h);
  if (was?.taps === taps) return was.habit;
  const checkins = { ...h.data.checkins };
  for (const { date, change } of taps) {
    // (As the stored days are: a day with nothing in it isn't there.)
    if (change.count > 0 || change.skipped)
      checkins[date] = {
        count: change.count,
        skipped: change.skipped,
        ...(change.for ? { for: change.for } : {}),
      };
    else delete checkins[date];
  }
  const shown: Habit = { ...h, data: { ...h.data, checkins } };
  baseOf.set(shown, h);
  made.set(h, { taps, habit: shown });
  return shown;
}
