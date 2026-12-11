import type { Placed } from './islands';

/**
 * The islands' layout as lib/islands.ts last laid it out (BOuZt1bm, gjwzs0xU): the list right
 * after the island at the window's left, or centred in the room beside it (placeLayout; `centred`
 * says which, IcS9gLDL), or null (the normal layout: a phone, a board, the calendar, a window too
 * narrow).
 */
export const islandsLayout = $state<{
  centred: Placed['how'] | null;
  /** Where it put the list's column (px from the window's left), or null */
  column: number | null;
  /** The task panel's width as it lays it out (open or not: what it'd be), or null */
  panelWidth: number | null;
  /** The task panel's width while its edge is dragged (lib/workspace/shell.svelte.ts) */
  dragged: number | null;
  /**
   * Centred, with a task panel's place: from its left edge to the right edge of the inset that
   * holds it (px), as last laid out. How far a panel coming slides in (DetailCard), without
   * reading the layout again after `relayoutNow` wrote it.
   */
  panelToEdge: number | null;
  /** Lays it out again now (lib/islands.ts sets it while the islands are on) */
  relayout: () => void;
  /** Lays it out at once, in this frame (a panel coming: its place before it slides there) */
  relayoutNow: () => void;
}>({
  centred: null,
  column: null,
  panelWidth: null,
  dragged: null,
  panelToEdge: null,
  relayout: () => {},
  relayoutNow: () => {},
});
