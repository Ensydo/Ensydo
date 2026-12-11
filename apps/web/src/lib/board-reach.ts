/**
 * Phones: how far a board's column is from the board's edges once the board is scrolled to it
 * (columns snap to the middle, the first and last as far as the board goes), in px. A card open
 * in it spans the screen by reaching out that far, wherever the board is scrolled to meanwhile
 * (from a link, the column is still far off screen as the card opens).
 */
export function phoneReach(board: HTMLElement, column: { left: number; width: number }) {
  const b = board.getBoundingClientRect();
  const start = column.left - b.left + board.scrollLeft;
  const room = board.clientWidth;
  const to = Math.max(0, Math.min(start + column.width / 2 - room / 2, board.scrollWidth - room));
  // (Scrolled to it already: where it really stopped, on a whole pixel.)
  const at = Math.abs(board.scrollLeft - to) <= 1 ? board.scrollLeft : to;
  const left = Math.max(0, start - at);
  return { left, right: Math.max(0, room - left - column.width) };
}

/**
 * Desktop: how far a column's scroller reaches out on either side while a card is open in it, in
 * px: the card reaches 8 px past its row (layout.css, `[data-place-card][data-board]`), and its
 * edge and shadow need room past that.
 */
export const DESKTOP_REACH = 12;
