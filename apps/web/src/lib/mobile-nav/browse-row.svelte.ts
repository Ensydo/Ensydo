import { PersistedState } from 'runed';
import { SEARCH_SLOT } from './bar-slots.svelte.js';

/**
 * Browse's bottom row on phones: five cells, one over each of the pill's buttons. The tools the
 * pill doesn't have (Search, Routines, Calendar) are always there, on the right until moved;
 * the other cells are favourites, any place a pill slot can open, grey until one is picked.
 * Kept per device, as the pill's places are. A cell is a place's value (bar-slots.svelte.ts) or
 * null (grey).
 */
export const browseRow = new PersistedState<(string | null)[]>('ensydo:browse-row', []);

/** How many cells the row has: as many as the pill has buttons (its places and Browse) */
export const CELL_COUNT = 5;

/** The tools that are always one tap away: in the pill, or else in this row */
export const ROW_TOOLS = [SEARCH_SLOT, 'habits', 'calendar'] as const;
export const isRowTool = (v: string | null | undefined): boolean =>
  !!v && (ROW_TOOLS as readonly string[]).includes(v);

/**
 * The row for the pill's places `pill`, from the stored cells: what the pill opens leaves the row
 * (it would show twice), as does a place that's gone (`opens` false). A tool the pill doesn't have
 * takes the rightmost grey cell (in Search · Routines · Calendar order), or else covers the
 * rightmost favourite. The favourite stays stored and shows again once the tool has gone back to
 * the pill.
 */
export function rowOf(
  saved: readonly (string | null)[],
  pill: readonly string[],
  opens: (v: string) => boolean = () => true,
): (string | null)[] {
  const row = Array.from({ length: CELL_COUNT }, (_, i) => saved[i] ?? null).map((v, i, all) =>
    v && !pill.includes(v) && all.indexOf(v) === i && opens(v) ? v : null,
  );
  const missing = ROW_TOOLS.filter((t) => !pill.includes(t) && !row.includes(t));
  for (const tool of missing.reverse()) {
    let at = row.lastIndexOf(null);
    for (let n = CELL_COUNT - 1; at < 0 && n >= 0; n--) if (!isRowTool(row[n] ?? null)) at = n;
    row[at] = tool;
  }
  return row;
}

/**
 * Whether cell `i` can open `value` (null: grey): not what the pill opens, and a tool there only
 * moves to another cell of the row (or a grey one): it can't go.
 */
export function canSet(row: readonly (string | null)[], i: number, value: string | null): boolean {
  if (value === row[i]) return true;
  if (value === null) return !isRowTool(row[i]);
  if (row.includes(value)) return true;
  return !isRowTool(row[i]) || row.includes(null);
}

/**
 * What to store once the row `shown` (rowOf of `saved`) became `next`: only the cells that
 * changed, so a favourite hidden under a tool or by the bar stays for later.
 */
export function toStore(
  saved: readonly (string | null)[],
  shown: readonly (string | null)[],
  next: readonly (string | null)[],
): (string | null)[] {
  return next.map((v, j) => (v === shown[j] ? (saved[j] ?? null) : v));
}

/**
 * Cell `i` set to `value` (null: grey). A value another cell holds swaps the two, as the pill's
 * places do; a tool that was in cell `i` moves to the rightmost grey cell.
 */
export function withCell(
  row: readonly (string | null)[],
  i: number,
  value: string | null,
): (string | null)[] {
  const next = [...row];
  if (!canSet(row, i, value)) return next;
  const was = next[i] ?? null;
  const j = value === null ? -1 : next.indexOf(value);
  next[i] = value;
  if (j >= 0) next[j] = was;
  else if (isRowTool(was)) next[next.lastIndexOf(null)] = was;
  return next;
}
