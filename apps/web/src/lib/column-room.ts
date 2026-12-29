import { navRoom } from '#lib/glass.js';

/**
 * A phone's board column (`scroller`: what scrolls its cards) uses the whole screen, as a list
 * does: once its cards would reach the bottom bar, it runs on under it to the screen's end, and
 * keeps room under its last card, which can be scrolled clear of the bar and + (XGaGiSrD: the last
 * one stayed behind the bar). A shorter column ends with its cards, its grey box (Cards) too.
 *
 * `data-under-bar` on the column says which (layout.css), `--nav-room` on the scroller how much.
 * Sizes as laid out, not as drawn: the page is scaled down behind an open card. The scroller's own
 * size tells of every change that matters: it's its cards' height until it fills the board.
 */
export function columnRoom(scroller: HTMLElement): (() => void) | void {
  const column = scroller.closest<HTMLElement>('[data-board-column]');
  const board = scroller.closest<HTMLElement>('[data-testid=board]');
  if (!column || !board) return;
  const measure = () => {
    const nav = document.querySelector<HTMLElement>('nav[data-fabs]');
    const room = nav ? navRoom(nav, window.innerHeight, false) : 0;
    const under = column.hasAttribute('data-under-bar');
    const kept = under ? parseFloat(getComputedStyle(scroller).paddingBottom) || 0 : 0;
    const at = board.getBoundingClientRect();
    const start =
      (scroller.getBoundingClientRect().top - at.top) * (board.offsetHeight / (at.height || 1));
    const reaches = start + scroller.scrollHeight - kept > board.clientHeight - room;
    if (reaches && nav) scroller.style.setProperty('--nav-room', `${Math.round(room)}px`);
    if (reaches !== under) column.toggleAttribute('data-under-bar', reaches);
  };
  const seen = new ResizeObserver(measure);
  seen.observe(scroller);
  seen.observe(board);
  return () => {
    seen.disconnect();
    column.removeAttribute('data-under-bar');
    scroller.style.removeProperty('--nav-room');
  };
}
