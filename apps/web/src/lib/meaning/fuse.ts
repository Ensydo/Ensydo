/**
 * Keyword and meaning results as one list (n232y15P): the related tasks to add after the rows
 * already shown, never reordering them (rank fusion, as planned): they come a moment after the
 * words' results, and moving rows already on screen would make Enter open another task than the
 * one shown first. The rows already shown (`shown`, their IDs): best first, those
 * `get` knows and `keep` lets through (the search's filters, shown lists, not deleted), none twice
 * and `extra` at most.
 */
export function relatedRows<T>(
  shown: string[],
  related: string[],
  get: (id: string) => T | undefined,
  keep: (t: T) => boolean,
  extra = 10,
): T[] {
  const seen = new Set(shown);
  const out: T[] = [];
  for (const id of related) {
    if (out.length >= extra) break;
    if (seen.has(id)) continue;
    seen.add(id);
    const t = get(id);
    if (t !== undefined && keep(t)) out.push(t);
  }
  return out;
}
