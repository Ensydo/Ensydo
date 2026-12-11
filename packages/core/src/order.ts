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
