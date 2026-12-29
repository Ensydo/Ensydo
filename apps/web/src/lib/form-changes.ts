import type { HabitChanges } from './habits';
import { oneLine } from './routine-description.js';

/**
 * What a form writes when it's saved: only what was changed in it since it opened, so another
 * device's change to the rest meanwhile stays.
 */

/** The same value, whatever order its keys are in (left out is the same as undefined) */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/** The fields of `now` that aren't as they were in `was` (the form as it opened) */
export const changed = <T extends object>(now: T, was: Partial<T>): Partial<T> =>
  Object.fromEntries(
    Object.entries(now).filter(([k, v]) => !same(v, was[k as keyof T])),
  ) as Partial<T>;

/** A list's colour, and whether its tasks show it in mixed views */
type Look = { color: string | null; marked: boolean };

/**
 * A list's tint after its form was saved, or undefined where neither its colour nor the mark was
 * changed in it. What wasn't changed there counts as it is in the list `now`. An older list's own
 * tint stays until its colour changes.
 */
export function tintChange(
  form: Look,
  was: Look,
  now: { color: string | null; tint: string | null },
): string | null | undefined {
  const recolored = form.color !== was.color;
  const remarked = form.marked !== was.marked;
  if (!recolored && !remarked) return undefined;
  if (!(remarked ? form.marked : now.tint)) return null;
  const color = recolored ? form.color : now.color;
  return color && (recolored || !now.tint) ? color : now.tint;
}

/**
 * What the routine editor changed (`was.description`: as stored; the field makes it one line). A
 * routine that's no chore any more has no Who.
 */
export const routineChanges = (now: HabitChanges, was: HabitChanges): Partial<HabitChanges> => ({
  ...changed(now, { ...was, description: oneLine(was.description) }),
  ...(now.kind !== was.kind && now.kind !== 'chore' ? { who: null } : {}),
});

/** The fields a menu set since it opened: what it set them to, and what they were before */
export type MenuEdits<T> = { set: Partial<T>; back: Partial<T> };

/**
 * Notes a menu's change: what it `sent`, and all fields before and after it (a change can bring
 * others along). One set elsewhere since the menu last did goes back to that.
 */
export function noteEdit<T extends object>(
  edits: MenuEdits<T>,
  sent: Partial<T>,
  before: T,
  after: T,
): void {
  const all = { ...changed(sent, {}), ...changed(after, before) } as Partial<T>;
  for (const k of Object.keys(all) as (keyof T)[]) {
    if (!(k in edits.set) || !same(edits.set[k], before[k])) edits.back[k] = before[k];
    edits.set[k] = all[k];
  }
}

/** The fields still as the menu set them, as they were before it */
export function editsBack<T extends object>(edits: MenuEdits<T>, now: T): Partial<T> {
  const mine = (Object.keys(edits.set) as (keyof T)[]).filter((k) => same(edits.set[k], now[k]));
  return changed(Object.fromEntries(mine.map((k) => [k, edits.back[k]])) as Partial<T>, now);
}
