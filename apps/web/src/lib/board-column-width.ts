/** A board column's default width in pixels (uJsQR8ci: 320, was 288) */
export const COLUMN_WIDTH = 320;
/** The narrowest and widest a board's columns can be made */
export const MIN_COLUMN_WIDTH = 200;
export const MAX_COLUMN_WIDTH = 640;

/** The default before uJsQR8ci, which the old key holds for every device that showed a board */
const OLD_DEFAULT = 288;

/**
 * The column width to start the new key (`ensydo:board-column-w`) with, from the old key's value:
 * a width dragged before comes over; the old default, nothing or junk gives the new default.
 */
export function fromOldColumnWidth(raw: string | null): number {
  const old = Number(raw);
  return Number.isFinite(old) && old > 0 && old !== OLD_DEFAULT ? old : COLUMN_WIDTH;
}
