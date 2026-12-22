/**
 * The desktop shell (G2: the sidebar written on a desk, the content on a sheet, the task panel
 * apart). Its look is routes/redesign.css; this is what the layout needs to know.
 */

/** Folded, the sidebar keeps a strip of its icons this wide (px; redesign.css --rd-strip) */
export const STRIP = 64;

/** A desktop board that slides sideways */
const BOARD = '[data-glass-ext], [data-testid=board][data-board-scroll]';

/**
 * While a desktop board is slid sideways (its columns running on under the sidebar),
 * the sidebar draws back to its icon strip and the sheet widens to it, as when it's folded
 * (`html[data-redesign-under]`); the pointer over the strip brings the sidebar back over the page
 * (redesign.css). `check` looks again (another view shown).
 */
export function trackBoardUnder(doc: Document): { check: () => void; stop: () => void } {
  const root = doc.documentElement;
  let frame = 0;
  const look = () => {
    frame = 0;
    const board = doc.querySelector<HTMLElement>(BOARD);
    const under = !!board && board.scrollLeft > 8;
    if (root.hasAttribute('data-redesign-under') !== under)
      root.toggleAttribute('data-redesign-under', under);
  };
  const check = () => {
    frame ||= requestAnimationFrame(look);
  };
  // (Only a board's own scroll slides it: a list's asked the whole page for a board on every frame.)
  const onScroll = (e: Event) => {
    if (e.target instanceof Element && e.target.matches(BOARD)) check();
  };
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  check();
  return {
    check,
    stop: () => {
      cancelAnimationFrame(frame);
      doc.removeEventListener('scroll', onScroll, { capture: true });
      root.removeAttribute('data-redesign-under');
    },
  };
}
