import { glideScroll, stopGlide } from '#lib/scroll-motion.svelte.js';
import { sideWheel, wheelPx } from '#lib/side-wheel.js';
import { untrack } from 'svelte';
import { slowed } from '#lib/animation-speed.js';
import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { prefs } from '#lib/prefs.svelte.js';
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from '#lib/board-column-width.js';
import type { Workspace } from './workspace.svelte.js';

/** A column's default width on a board */
export { COLUMN_WIDTH } from '#lib/board-column-width.js';

/**
 * The board scrolls sideways with the wheel (sideWheel), unless the pointer is on a column that
 * can scroll itself. A card open in its column (desktops: portalled into the board) is its own:
 * the wheel over it scrolls its content, never the board, not even sideways or at its end, so
 * the card doesn't slide away from under the pointer (VuAcoFf5).
 */
export function boardWheel(el: HTMLElement) {
  const wheel = sideWheel(el, (e) => {
    const target = e.target as Element;
    if (target.closest('[data-float-card]')) return true;
    const column = target.closest('[data-board-column]');
    const own = column?.querySelector<HTMLElement>('[data-column-scroll]');
    return !!own && own.scrollHeight > own.clientHeight + 1;
  });
  // Sideways (a trackpad, shift+wheel) the browser would scroll the board itself.
  const onCardWheel = (e: WheelEvent) => {
    const target = e.target as Element;
    if (e.ctrlKey || !target.closest('[data-float-card]')) return;
    if (!e.shiftKey && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    if (!scrollsOwn(target, el, 'x', wheelPx(e, e.deltaX || e.deltaY))) e.preventDefault();
  };
  el.addEventListener('wheel', onCardWheel, { passive: false });
  wheels.set(el, wheel);
  return () => {
    wheels.delete(el);
    wheel.destroy();
    el.removeEventListener('wheel', onCardWheel);
  };
}

/**
 * What isn't the board's empty space: cards (a card open in place too, whose marked quick-add
 * words are clicks: a pan took them), what can be clicked or typed in, columns' headers
 */
const NOT_EMPTY =
  'li,button,a,input,textarea,label,mark,[data-float-card],[contenteditable],[role=button],[role=separator],[data-place-card],[data-column-handle],[data-dnd-overlay]';

/**
 * Desktop: the board's empty space (between and below its columns' cards) drags the board
 * sideways with the mouse, showing a hand. A drag that moved it
 * isn't a click (which would close a card open in place).
 */
export function boardPan(el: HTMLElement) {
  let pan: { x: number; left: number; moved: boolean } | null = null;
  const scrolls = () => el.scrollWidth > el.clientWidth + 1;
  const empty = (t: EventTarget | null) =>
    t instanceof Element && el.contains(t) && !t.closest(NOT_EMPTY);
  const onOver = (e: PointerEvent) => {
    if (pan || e.pointerType !== 'mouse') return;
    el.toggleAttribute('data-pannable', empty(e.target) && scrolls());
  };
  const onLeave = () => {
    if (!pan) el.removeAttribute('data-pannable');
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !empty(e.target) || !scrolls()) return;
    // (No text selected along the way.)
    e.preventDefault();
    wheels.get(el)?.stop();
    stopGlide(el);
    pan = { x: e.clientX, left: el.scrollLeft, moved: false };
    el.setPointerCapture(e.pointerId);
    el.setAttribute('data-panning', '');
  };
  const onMove = (e: PointerEvent) => {
    if (!pan) return;
    const dx = e.clientX - pan.x;
    if (Math.abs(dx) > 3) pan.moved = true;
    if (pan.moved) el.scrollLeft = pan.left - dx;
  };
  const onUp = (e: PointerEvent) => {
    if (!pan) return;
    if (pan.moved) {
      // The click that follows lands where the drag ended: not a click on the page.
      const swallow = (c: MouseEvent) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    }
    pan = null;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    el.removeAttribute('data-panning');
  };
  el.addEventListener('pointerover', onOver);
  el.addEventListener('pointerleave', onLeave);
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  return () => {
    el.removeEventListener('pointerover', onOver);
    el.removeEventListener('pointerleave', onLeave);
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
    el.removeAttribute('data-pannable');
    el.removeAttribute('data-panning');
  };
}

/**
 * The details card floats over the board's right side: an opened card's column slides out from
 * under it (and back in from the left), so the card stays in sight beside its details. Called
 * while a board view (a list's or an area's) starts.
 */
export function keepOpenCardInSight(ws: Workspace) {
  const { sel, shell, board: boardUi } = ws;
  $effect(() => {
    const id = sel.selectedId;
    if (!shell.paneShown || !id) return;
    const width = untrack(() => shell.detailWidth);
    const frame = requestAnimationFrame(() => {
      const el = boardUi.boardEl;
      const column = el
        ?.querySelector(`[data-task-id="${CSS.escape(id)}"]`)
        ?.closest('[data-board-column]');
      if (!el || !column) return;
      const board = el.getBoundingClientRect();
      const at = column.getBoundingClientRect();
      // Clear of the card: its width, its 0.75rem from the edge and as much again in between.
      const end = board.right - width - 24 - 16;
      const by =
        at.right > end ? at.right - end : at.left < board.left ? at.left - board.left - 16 : 0;
      if (by) void glideScroll(el, { left: el.scrollLeft + by });
    });
    return () => cancelAnimationFrame(frame);
  });
}

/** Each board's eased wheel (boardWheel), for the header above it */
const wheels = new WeakMap<
  HTMLElement,
  { by: (delta: number, e?: WheelEvent) => boolean; stop: () => void }
>();

/** Whether something between `from` and `root` (not `root`) can scroll `delta` along `axis` */
function scrollsOwn(from: Element, root: Element, axis: 'x' | 'y', delta: number) {
  for (let el: Element | null = from; el && el !== root; el = el.parentElement) {
    const overflow = getComputedStyle(el)[axis === 'x' ? 'overflowX' : 'overflowY'];
    if (overflow !== 'auto' && overflow !== 'scroll') continue;
    const at = axis === 'x' ? el.scrollLeft : el.scrollTop;
    const max = axis === 'x' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    if (max > 1 && (delta === 0 || (delta < 0 ? at > 0 : at < max - 1))) return true;
  }
  return false;
}

/**
 * The page above a board (its title, description, notices and filters) scrolls the board
 * sideways too: the wheel (eased, as over the board), a trackpad's or shift+wheel's sideways
 * scroll, and on touch screens a sideways swipe, which lands on a column where the board snaps.
 * What scrolls on its own in there (the filter chips) keeps its scroll; vertical swipes and
 * text selection are left alone.
 */
export function boardHeaderScroll(getBoard: () => HTMLElement | null) {
  return (root: HTMLElement) => {
    /** The board, unless `target` is in it (it scrolls itself there) */
    const boardFor = (target: EventTarget | null) => {
      const board = getBoard();
      return board && target instanceof Element && !board.contains(target) ? board : null;
    };

    const onWheel = (e: WheelEvent) => {
      const board = boardFor(e.target);
      if (!board || e.ctrlKey) return;
      const target = e.target as Element;
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!sideways) {
        if (scrollsOwn(target, root, 'y', e.deltaY)) return;
        if (wheels.get(board)?.by(wheelPx(e, e.deltaY), e)) e.preventDefault();
        return;
      }
      // (Shift+wheel comes as deltaY in some browsers.)
      const dx = wheelPx(e, e.deltaX || e.deltaY);
      if (scrollsOwn(target, root, 'x', dx)) return;
      e.preventDefault();
      wheels.get(board)?.stop();
      stopGlide(board);
      board.scrollLeft += dx;
    };

    // A swipe: where it started, the board's scroll then, and the last moves (for its speed).
    let swipe: {
      board: HTMLElement;
      x: number;
      y: number;
      left: number;
      axis: 'x' | 'y' | null;
      moves: { x: number; t: number }[];
    } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      swipe = null;
      const board = boardFor(e.target);
      const t = e.touches[0];
      if (!board || !t || e.touches.length !== 1) return;
      // The chips swipe on their own (when there's more of them than fits).
      if (scrollsOwn(e.target as Element, root, 'x', 0)) return;
      wheels.get(board)?.stop();
      stopGlide(board);
      swipe = { board, x: t.clientX, y: t.clientY, left: board.scrollLeft, axis: null, moves: [] };
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!swipe || !t) return;
      const dx = t.clientX - swipe.x;
      const dy = t.clientY - swipe.y;
      if (!swipe.axis) {
        if (Math.hypot(dx, dy) < 8) return;
        swipe.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        // From where the swipe is taken over, so the board doesn't jump by the slop.
        swipe.x = t.clientX;
        // Snapping would pull it back on every move.
        if (swipe.axis === 'x') swipe.board.style.scrollSnapType = 'none';
      }
      if (swipe.axis !== 'x') return;
      e.preventDefault();
      swipe.board.scrollLeft = swipe.left - (t.clientX - swipe.x);
      swipe.moves.push({ x: t.clientX, t: e.timeStamp });
      if (swipe.moves.length > 5) swipe.moves.shift();
    };
    const onTouchEnd = (e: TouchEvent) => {
      const s = swipe;
      swipe = null;
      if (!s || s.axis !== 'x') return;
      const { board, moves } = s;
      // Its speed over the last moves, in px/ms (positive: further right on the board).
      const first = moves[0];
      const last = moves.at(-1);
      const v =
        first && last && last.t - first.t > 0 && e.timeStamp - last.t < 100
          ? (first.x - last.x) / (last.t - first.t)
          : 0;
      board.style.scrollSnapType = '';
      const at = board.scrollLeft;
      const snaps = snapPoints(board);
      let to = at + v * 250;
      if (snaps.length) {
        // The nearest column, or with a flick the next one that way.
        const near = snaps.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a));
        const next =
          v > 0.3
            ? snaps.find((p) => p > at + 1)
            : v < -0.3
              ? snaps.findLast((p) => p < at - 1)
              : undefined;
        to = next ?? near;
      }
      void glideScroll(board, { left: to });
    };

    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('touchend', onTouchEnd);
    root.addEventListener('touchcancel', onTouchEnd);
    return () => {
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('touchend', onTouchEnd);
      root.removeEventListener('touchcancel', onTouchEnd);
    };
  };
}

/** Where a snapping board can come to rest (its columns centred), none when it doesn't snap */
function snapPoints(board: HTMLElement) {
  if (!getComputedStyle(board).scrollSnapType.includes('x')) return [];
  const box = board.getBoundingClientRect();
  const max = board.scrollWidth - board.clientWidth;
  return [...board.children]
    .filter((el) => getComputedStyle(el).scrollSnapAlign.includes('center'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const p = board.scrollLeft + r.left - box.left + r.width / 2 - board.clientWidth / 2;
      return Math.min(max, Math.max(0, p));
    })
    .sort((a, b) => a - b);
}

/** The board's element and its sideways movement: edge sliding while dragging, column widths. */
export class BoardUi {
  readonly #ws!: Workspace;

  boardEl = $state<HTMLElement | null>(null);
  /** The board column a card is held below, which shows as the drop target. */
  belowColumn = $state<string | null>(null);
  #edgeTimer: ReturnType<typeof setInterval> | undefined;
  #firstTimer: ReturnType<typeof setTimeout> | undefined;
  #edgeDir = 0;
  #slideFrame = 0;

  /**
   * A column's width on a board: the board's own (View options › Column width, xzcBUHPB), else
   * this device's.
   */
  readonly columnWidth = $derived(this.#ownWidth ?? prefs.boardColumnWidth.current);

  /** The shown board's own column width on this device, if one was chosen */
  get #ownWidth() {
    const id = this.#ws.nav.lookKey;
    const w = id ? this.#ws.nav.looks.current[id]?.columnWidth : undefined;
    return typeof w === 'number' && Number.isFinite(w)
      ? Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, w))
      : undefined;
  }

  /** Sets the shown board's column width (View options' slider) */
  setColumnWidth = (px: number) => {
    const id = this.#ws.nav.lookKey;
    const w = Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, px)));
    if (id) this.#ws.nav.chooseLook(id, { columnWidth: w });
  };

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /**
   * On phones a board shows one column at a time: holding a dragged card at the screen's left
   * or right edge slides to the column on that side (again every 700 ms while it stays there).
   * + dragged in (`plus`): nearer the edge and held a little longer, as it starts out close to it.
   * Whether it's at an edge.
   */
  edgeScroll = (x: number | null, plus = false): boolean => {
    const EDGE = plus ? 32 : 40;
    const dir =
      x === null || !this.#ws.shell.phone || !this.boardEl
        ? 0
        : x < EDGE
          ? -1
          : x > innerWidth - EDGE
            ? 1
            : 0;
    if (dir === this.#edgeDir) return !!dir;
    this.#edgeDir = dir;
    clearInterval(this.#edgeTimer);
    clearTimeout(this.#firstTimer);
    if (!dir) return false;
    const step = () => {
      const column = this.boardEl?.querySelector<HTMLElement>('[data-board-column]');
      if (!column || !this.boardEl) return;
      this.#slide(this.boardEl, dir * (column.offsetWidth + 12));
    };
    this.#edgeTimer = setInterval(step, plus ? 900 : 700);
    this.#firstTimer = setTimeout(step, plus ? 450 : 250);
    return true;
  };

  /**
   * Slides the board by `by` pixels, eased, frame by frame: the browser's smooth scrolling gets
   * cut short while dragging, and snapping would pull it back halfway, so it's off meanwhile.
   */
  #slide(el: HTMLElement, by: number) {
    cancelAnimationFrame(this.#slideFrame);
    const from = el.scrollLeft;
    const to = Math.min(el.scrollWidth - el.clientWidth, Math.max(0, from + by));
    if (to === from) return;
    // The motion tokens, slowed with the rest, in whole pixels.
    const ms = reducedMotion() ? 0 : slowed(MOTION.move);
    const start = performance.now();
    el.style.scrollSnapType = 'none';
    const frame = (now: number) => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1;
      const eased = 1 - (1 - t) ** 3;
      const at = from + (to - from) * eased;
      el.scrollLeft = Math.round(at);
      if (t < 1) this.#slideFrame = requestAnimationFrame(frame);
      else el.style.scrollSnapType = '';
    };
    this.#slideFrame = requestAnimationFrame(frame);
  }
}
