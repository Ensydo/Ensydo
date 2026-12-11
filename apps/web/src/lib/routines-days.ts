import type { Attachment } from 'svelte/attachments';
import { keyboardFocus } from './focus-modality.js';

/**
 * The Routines table's days (PPEBEJPI): Auto, as many as fit beside the names (5 to 14), or a
 * number picked in the View options; more than fit show in a window, today at its right edge,
 * and the page moves them sideways (`daysPan`).
 */

/** The table's days in the View options: as many as fit, or this many */
export type RoutinesDays = 'auto' | '7' | '14' | '30';
export const ROUTINES_DAYS: RoutinesDays[] = ['auto', '7', '14', '30'];

/** Room for a routine's name, then a day's column (1.75rem and the gap), in rem */
const NAME_REM = 11;
const COLUMN_REM = 2;

/** The days the table has and how many of them show, for a page `width` px wide */
export function tableDays(
  choice: RoutinesDays,
  width: number,
  rem: number,
): { days: number; shown: number } {
  const fit = Math.max(5, Math.floor((width - NAME_REM * rem) / (COLUMN_REM * rem)) || 5);
  // (A stored value this build doesn't know: Auto.)
  if (choice === 'auto' || !ROUTINES_DAYS.includes(choice)) {
    const days = Math.min(14, fit);
    return { days, shown: days };
  }
  const days = Number(choice);
  return { days, shown: Math.min(days, fit) };
}

/** How far the days can move: the columns that don't fit, in px */
export const maxShift = (t: { days: number; shown: number }, rem: number) =>
  Math.max(0, t.days - t.shown) * COLUMN_REM * rem;

/** Past this a touch is a swipe, not a tap */
const SLOP = 8;

/**
 * Moves the table's day windows sideways (`shift`: px towards earlier days, 0 with today at the
 * right edge): a horizontal wheel or trackpad swipe over the table, a sideways swipe on its days
 * (touch and pen; vertical ones scroll the page), and the keyboard's focus on a day out of view.
 */
export function daysPan(
  get: () => { shift: number; max: number },
  set: (shift: number) => void,
): Attachment<HTMLElement> {
  return (el) => {
    const move = (by: number) => {
      const { shift, max } = get();
      const next = Math.min(max, Math.max(0, shift + by));
      if (next !== shift) set(next);
      return next !== shift;
    };
    const wheel = (e: WheelEvent) => {
      if (!get().max) return;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (Math.abs(dx) <= Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
      // Right (positive) goes to later days, as a scroller does
      e.preventDefault();
      move(-dx * (e.deltaMode === 1 ? 16 : 1));
    };
    let swipe: { id: number; x: number; y: number; on: boolean } | null = null;
    let swiped = false;
    const down = (e: PointerEvent) => {
      swiped = false;
      if (e.pointerType === 'mouse' || !get().max) return;
      if (!(e.target as Element).closest('[data-days-window]')) return;
      swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
    };
    const pointermove = (e: PointerEvent) => {
      if (!swipe || e.pointerId !== swipe.id) return;
      const dx = e.clientX - swipe.x;
      if (!swipe.on) {
        if (Math.abs(dx) < SLOP || Math.abs(dx) < Math.abs(e.clientY - swipe.y)) return;
        swipe.on = swiped = true;
      }
      move(dx);
      swipe.x = e.clientX;
    };
    // A sideways swipe is the days', not the browser's: no scroll or fling that a following tap
    // would only stop (Chrome then sends that tap no click)
    const touchmove = (e: TouchEvent) => {
      if (swipe?.on && e.cancelable) e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      if (swipe?.id !== e.pointerId) return;
      swipe = null;
      // The click a swipe's end may bring comes in this task; none later is the swipe's
      if (swiped) setTimeout(() => (swiped = false));
    };
    // A swipe that ends on a day doesn't tap it
    const click = (e: MouseEvent) => {
      if (!swiped) return;
      swiped = false;
      e.stopPropagation();
      e.preventDefault();
    };
    // A day reached by Tab: into view (not a clicked one: moved under the pointer, its click is lost)
    const focusin = (e: FocusEvent) => {
      const day = e.target as HTMLElement;
      const win = day.closest('[data-days-window]');
      if (!win || win === day || !keyboardFocus(day)) return;
      const a = day.getBoundingClientRect();
      const b = win.getBoundingClientRect();
      if (a.left < b.left) move(b.left - a.left);
      else if (a.right > b.right) move(b.right - a.right);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', pointermove);
    el.addEventListener('touchmove', touchmove, { passive: false });
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', click, true);
    el.addEventListener('focusin', focusin);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', pointermove);
      el.removeEventListener('touchmove', touchmove);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('click', click, true);
      el.removeEventListener('focusin', focusin);
    };
  };
}
