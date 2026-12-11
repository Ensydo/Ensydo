/**
 * `next`, or `prev` when it holds the same entries: what a `$derived` hands on, so what reads it
 * isn't worked out again when nothing in it changed (Svelte compares a derived's values with
 * `===`). An entry whose value is an object with the same fields keeps `prev`'s object, so it
 * counts as the same too. What every task edit made anew from `view.lists` (a new list object
 * for its list), and with it every rendered row's props (bszVigRP).
 */
export function kept<K, V>(
  prev: ReadonlyMap<K, V> | undefined,
  next: Map<K, V>,
): ReadonlyMap<K, V> {
  if (!prev) return next;
  let same = prev.size === next.size;
  for (const [k, v] of next) {
    if (!prev.has(k)) {
      same = false;
      continue;
    }
    const was = prev.get(k) as V;
    if (was === v) continue;
    if (sameFields(was, v)) next.set(k, was);
    else same = false;
  }
  return same ? prev : next;
}

function sameFields(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) =>
    Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

/** `next`, or `prev` when it holds the very same items in the same order */
export function keptItems<T>(prev: readonly T[] | undefined, next: T[]): T[] {
  return prev && sameItems(prev, next) ? (prev as T[]) : next;
}

/**
 * `next`, or `prev` when every group is the same (key, heading, the very same tasks): what a view
 * arranges again after every read (`arrange` makes new groups each time) hands on the same groups
 * when nothing in them changed, so the rows aren't worked out again (jwrTKxzX). A group that is
 * the same keeps its object even when others changed.
 */
export function keptGroups<
  G extends { key: string; label: string | null; tasks: readonly unknown[]; warn?: boolean },
>(prev: readonly G[] | undefined, next: G[]): G[] {
  if (!prev) return next;
  const byKey = new Map(prev.map((g) => [g.key, g]));
  let same = prev.length === next.length;
  const out = next.map((g, i) => {
    const was = byKey.get(g.key);
    const keep =
      was &&
      was.label === g.label &&
      !!was.warn === !!g.warn &&
      Object.keys(was).length === Object.keys(g).length &&
      sameItems(was.tasks, g.tasks);
    if (!keep || prev[i] !== was) same = false;
    return keep ? was : g;
  });
  return same ? (prev as G[]) : out;
}

const sameItems = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);
