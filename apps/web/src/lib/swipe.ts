import type { SwipeAction } from '@ensydo/kernel';
import { tick } from '#lib/haptics.js';
import type { Attachment } from 'svelte/attachments';
import { m } from './i18n';

/** What swiping a task does, per direction (Settings, synced). */
export type { SwipeAction };

export const SWIPE_ACTIONS: {
  value: SwipeAction;
  label: () => string;
  bg: string;
  /** It works on a note too (a note has nothing to complete and no date) */
  notes?: true;
}[] = [
  { value: 'select', label: () => m.swipe_select(), bg: 'bg-primary', notes: true },
  { value: 'complete', label: () => m.mark_done(), bg: 'bg-success' },
  { value: 'delete', label: () => m.action_delete(), bg: 'bg-destructive', notes: true },
  { value: 'today', label: () => m.day_today(), bg: 'bg-info' },
  { value: 'tomorrow', label: () => m.day_tomorrow(), bg: 'bg-warning' },
  { value: 'date', label: () => m.swipe_date(), bg: 'bg-info' },
  // eslint-disable-next-line ensydo-style/tokens -- a neutral swipe action no token names
  { value: 'menu', label: () => m.swipe_menu(), bg: 'bg-slate-500', notes: true },
  { value: 'none', label: () => m.swipe_none(), bg: '' },
];

/** Whether a swipe set to `action` does something on a task of this kind */
export const swipeFits = (action: SwipeAction, kind: string | undefined) =>
  action !== 'none' && (kind !== 'note' || !!SWIPE_ACTIONS.find((a) => a.value === action)?.notes);

/** Distance in px before a move counts as a swipe, and how far it must go to act. */
const SLOP = 10;
const MAX_TRIGGER = 110;

export interface SwipeState {
  /** How far the row is moved; 0 at rest */
  dx: number;
  /** The row is following the finger (no transition) */
  active: boolean;
  /** It went far enough to act when let go */
  armed: boolean;
}

/**
 * Lets a row follow a horizontal touch swipe and calls `onswipe` with the direction once it was
 * swiped far enough. Only touch: a mouse drags text or the drag handle. Vertical moves scroll as
 * usual (the row needs `touch-action: pan-y`).
 *
 * The touch is followed on the document from its start, wherever its events go: a drag that takes
 * it over (dnd-kit captures it to the body) or a row drawn again mustn't leave the row moved,
 * following nothing, with every later touch ignored (CNUNel4v). Detached mid-swipe, it springs back.
 */
export function swipeable(opts: {
  state: SwipeState;
  /** Whether swiping that way does something */
  enabled: (dir: 'left' | 'right') => boolean;
  onswipe: (dir: 'left' | 'right') => void;
  /** While true (the row is being dragged to a new place), the row doesn't swipe. */
  paused?: () => boolean;
}): Attachment<HTMLElement> {
  return (el) => {
    let start: { x: number; y: number; id: number } | null = null;
    let horizontal = false;
    /** How far a swipe must go to act, measured when it starts (rows don't watch their size). */
    let trigger = MAX_TRIGGER;
    /** A swipe just ended: the click that follows it mustn't open the task. */
    let swallowClick = false;
    const s = opts.state;
    const doc = el.ownerDocument;

    const reset = () => {
      if (start) {
        doc.removeEventListener('pointermove', move, true);
        doc.removeEventListener('pointerup', up, true);
        doc.removeEventListener('pointercancel', cancel, true);
      }
      start = null;
      horizontal = false;
      s.active = false;
      s.armed = false;
      s.dx = 0;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      // A second finger is left alone. A first one while a touch is still followed: that touch
      // ended where nothing told us (or its ID came back), so this one starts afresh.
      if (start && e.pointerId !== start.id && e.isPrimary === false) return;
      reset();
      // Not from the drag handle or the checkbox.
      if ((e.target as Element).closest('[data-no-swipe], button[role=checkbox]')) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      doc.addEventListener('pointermove', move, true);
      doc.addEventListener('pointerup', up, true);
      doc.addEventListener('pointercancel', cancel, true);
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      if (opts.paused?.()) return reset();
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!horizontal) {
        if (Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx)) return reset();
        if (Math.abs(dx) < SLOP || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        horizontal = true;
        trigger = Math.min(MAX_TRIGGER, el.offsetWidth * 0.35);
        s.active = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic events (tests) have no active pointer; the row still follows.
        }
      }
      const dir = dx > 0 ? 'right' : 'left';
      // A little resistance where nothing happens.
      s.dx = opts.enabled(dir) ? dx : dx / 6;
      const armed = Math.abs(s.dx) >= trigger;
      // A click as it crosses the point where letting go acts, and back.
      if (armed !== s.armed && opts.enabled(dir)) tick();
      s.armed = armed;
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = s.dx;
      const wasHorizontal = horizontal;
      const dir = dx > 0 ? 'right' : 'left';
      reset();
      if (!wasHorizontal) return;
      swallowClick = true;
      setTimeout(() => (swallowClick = false), 400);
      if (Math.abs(dx) >= trigger && opts.enabled(dir)) opts.onswipe(dir);
    };
    const cancel = (e: PointerEvent) => {
      if (start && e.pointerId === start.id) reset();
    };
    const click = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('click', click, true);
    return () => {
      reset();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('click', click, true);
    };
  };
}
