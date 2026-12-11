import type { Attachment } from 'svelte/attachments';
import { reducedMotion } from './motion.svelte.js';

/**
 * A wheel's column dragged with a mouse or pen (the user, 2026-12-03: only the scroll wheel
 * moved it): the column follows the pointer, then settles on the nearest row (`row` px tall, a
 * row centred at every multiple of it). Touch scrolls the column itself. A drag isn't a click:
 * the row under the pointer at its end isn't picked.
 */
export function wheelDrag(row: number): Attachment<HTMLElement> {
  return (el) => {
    let start: { y: number; top: number; id: number } | null = null;
    let moved = false;
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      start = { y: e.clientY, top: el.scrollTop, id: e.pointerId };
      moved = false;
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = e.clientY - start.y;
      if (!moved && Math.abs(dy) < 4) return;
      if (!moved) {
        moved = true;
        el.setPointerCapture(e.pointerId);
        // (Snapping would pull it back to a row while it follows the pointer)
        el.style.scrollSnapType = 'none';
      }
      el.scrollTop = start.top - dy;
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      if (!moved) return;
      el.style.scrollSnapType = '';
      el.scrollTo({
        top: Math.round(el.scrollTop / row) * row,
        behavior: reducedMotion() ? 'instant' : 'smooth',
      });
    };
    const click = (e: MouseEvent) => {
      if (!moved) return;
      moved = false;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', click, true);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('click', click, true);
    };
  };
}
