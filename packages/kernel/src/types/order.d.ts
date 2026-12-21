/** Fractional order keys: a key between two neighbours (null means start or end of the list). */
export declare function orderBetween(before: string | null, after: string | null): string;
export declare function ordersBetween(
  before: string | null,
  after: string | null,
  n: number,
): string[];
/**
 * The order a sort puts two text fields in (a task's `order`, `id`, `pinnedAt`, ...): strings by
 * code units, before anything that isn't one (a record without the field, `null`, a number),
 * which all tie. Total, unlike `a < b ? -1 : a > b ? 1 : 0`, which gives 0 for a string against
 * `undefined`: a sort's result then depends on the engine, and the Rust kernel's sort may panic
 * on it (MrTKMV6A). Same as `ensydo-kernel` `js::cmp_text`.
 */
export declare function cmpText(a: unknown, b: unknown): number;
