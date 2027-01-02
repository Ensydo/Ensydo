import type { Attachment } from 'svelte/attachments';

/** A board's first column (not what else lies in it: the room under an open card, a drag's copy) */
const firstSlot = (board: HTMLElement) =>
  [...board.children].find((c) => c.querySelector('[data-board-column]')) as
    HTMLElement | undefined;

/**
 * A board opens on its first column, also when that one comes late (aANPPMy5): calendar events are
 * read after the tasks, and the browser keeps the column it had snapped to, so on a phone the
 * Schedule came in out of sight on the left. Until the board is scrolled, it stays at its start;
 * from then on a column coming in before the others moves nothing in sight. Not while something is
 * `dragged`: the drag keeps its own row in place (Drag's #keepRow). `_place` is what the board
 * shows: views share one board and its scroll, so whether it's scrolled is looked at anew in each.
 */
export function opensFirst(
  _place: string | null | undefined,
  dragged: () => boolean,
): Attachment<HTMLElement> {
  return (board) => {
    let first = firstSlot(board);
    let left = board.scrollLeft;
    let moved = left > 1;
    /** At its start in this frame and the next: a scroll then is the browser's, not someone's */
    let holding = 0;

    const toStart = () => {
      // Without snapping for a moment, or the browser goes back to the column it had snapped to.
      const snap = board.style.scrollSnapType;
      board.style.scrollSnapType = 'none';
      board.scrollLeft = left = 0;
      board.style.scrollSnapType = snap;
    };
    const release = () => {
      cancelAnimationFrame(holding);
      holding = 0;
    };
    const hold = () => {
      release();
      toStart();
      holding = requestAnimationFrame(() => {
        holding = requestAnimationFrame(() => (holding = 0));
      });
    };
    const onScroll = () => {
      if (holding && board.scrollLeft > 1) return toStart();
      left = board.scrollLeft;
      if (left > 1) moved = true;
    };
    /** Someone's own, wherever they scroll it from (the header, the jump menu): never taken back */
    const onInput = () => holding && release();

    const columns = new MutationObserver((changes) => {
      const was = first;
      first = firstSlot(board);
      if (!first || first === was) return;
      // Come in just now, not put in another order.
      const isNew =
        changes.some((c) => [...c.addedNodes].includes(first!)) &&
        !changes.some((c) => [...c.removedNodes].includes(first!));
      if (!isNew || dragged()) return;
      if (!moved) return hold();
      if (was?.isConnected) board.scrollLeft = left += was.offsetLeft - first.offsetLeft;
    });
    columns.observe(board, { childList: true });
    board.addEventListener('scroll', onScroll, { passive: true });
    const inputs = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const type of inputs) addEventListener(type, onInput, { passive: true, capture: true });
    return () => {
      release();
      columns.disconnect();
      board.removeEventListener('scroll', onScroll);
      for (const type of inputs) removeEventListener(type, onInput, { capture: true });
    };
  };
}
