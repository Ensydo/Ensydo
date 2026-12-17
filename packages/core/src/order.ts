import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

/**
 * Neighbours with the same key (two devices or agents put a task in the same place at once, e.g.
 * parallel `ensydo add`s at the top) have no key between them, and fractional-indexing throws
 * (" >= "), which failed adding a task beside one of them (ihrMMmby). The new key then goes
 * right after both instead: `before + '1'` sorts after `before` and before any other key that
 * isn't `before` plus a smaller suffix. A save must never fail on its place.
 */
function upper(before: string | null, after: string | null): string | null {
  return before !== null && before === after ? `${before}1` : after;
}

/** Fractional order keys: a key between two neighbours (null means start or end of the list). */
export function orderBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, upper(before, after));
}

export function ordersBetween(before: string | null, after: string | null, n: number): string[] {
  return generateNKeysBetween(before, upper(before, after), n);
}

/**
 * The order a sort puts two text fields in (a task's `order`, `id`, `pinnedAt`, ...): strings by
 * code units, before anything that isn't one (a record without the field, `null`, a number),
 * which all tie. Total, unlike `a < b ? -1 : a > b ? 1 : 0`, which gives 0 for a string against
 * `undefined`: a sort's result then depends on the engine, and the Rust kernel's sort may panic
 * on it (MrTKMV6A). Same as `ensydo-kernel` `js::cmp_text`.
 */
export function cmpText(a: unknown, b: unknown): number {
  if (typeof a !== 'string') return typeof b === 'string' ? 1 : 0;
  if (typeof b !== 'string') return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}
