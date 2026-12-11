/**
 * The desktop shell (G2: the sidebar written on a desk, the content on a sheet, the task panel
 * apart). Its look is routes/redesign.css; this is what the layout needs to know.
 */

/** Folded, the sidebar keeps a strip of its icons this wide (px; redesign.css --rd-strip) */
export const STRIP = 64;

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
    const board = doc.querySelector<HTMLElement>(
      '[data-glass-ext], [data-testid=board][data-board-scroll]',
    );
    const under = !!board && board.scrollLeft > 8;
    if (root.hasAttribute('data-redesign-under') !== under)
      root.toggleAttribute('data-redesign-under', under);
  };
  const check = () => {
    frame ||= requestAnimationFrame(look);
  };
  doc.addEventListener('scroll', check, { capture: true, passive: true });
  check();
  return {
    check,
    stop: () => {
      cancelAnimationFrame(frame);
      doc.removeEventListener('scroll', check, { capture: true });
      root.removeAttribute('data-redesign-under');
    },
  };
}
