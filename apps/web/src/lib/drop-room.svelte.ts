import { glideToRest } from '#lib/composite.js';
import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { play, settle } from '#lib/motion/runtime/play.js';
import { CURVES, REST } from '#lib/motion/runtime/plan.js';
import { spotsIn } from '#lib/routine-groups.js';
import { cubicOut } from 'svelte/easing';
import { fade } from 'svelte/transition';
import { untrack } from 'svelte';
import type { RoutineSpot } from '@ensydo/kernel';

/** Where a new task dragged into a list goes: next to a task, or at the top of a section (`null`:
 * of a list with no tasks and no sections, or a board's column of the tasks without one); `list`:
 * the list it's in, on an area's board; `day`: a day's column with events and no tasks. */
export type ListSpot =
  { task: string; before: boolean } | { section: string | null; list?: string; day?: string };

/** What moves aside for the room: `marginLeft`, one of those standing side by side (Today's routine
 * circles), with the ones after it */
type Side = 'marginTop' | 'marginBottom' | 'paddingBottom' | 'marginLeft';

/**
 * The room a new task dragged into the list makes for itself: the rows part at the spot nearest
 * the pointer and an outline (the ghost) shows there, gliding with the room as it moves. Phones'
 * + dragged in (add-drag) and files dragged onto the app (file-drop, kRyyv2ka). Call it while a
 * component is set up (the outline's glide is an effect).
 */
export function dropRoom() {
  /** The line where the dragged task would go, in screen coordinates */
  let line = $state<{ top: number; left: number; width: number } | null>(null);
  /** The ghost's height (a row's or card's), and whether it's a board's card or a circle */
  let ghost = $state({ height: 44, card: false, round: false });
  /** The spot the room is at, while it's open */
  let atSpot: Spot | null = null;
  /** The room the new task gets in the list: a one-line row's (or card's) height, with the
   * space rows keep around them on both sides. */
  let room = 44;
  /** The row or heading moved aside to make room, and how (the habits block: its own padding) */
  let gapAt: { el: HTMLElement; side: Side } | null = null;
  /** The cards beside it in a grid's row, given the same room (else they stretched with it) */
  let besides: HTMLElement[] = [];
  const clearBesides = () => {
    for (const b of besides) b.style.marginTop = '';
    besides = [];
  };
  /** Counts the spots the room went to: the outline glides when it moves to another one. */
  let spot = $state(0);
  /** The new task's outline: this much smaller than the room on each side, so it never touches the rows. */
  const GHOST_INSET = 4;
  /** How long the room takes to open or close, in ms (layout.css: a move) */
  const gapMs = () => MOTION.move;
  /** What glides when the room moves (rows, and the sections around them) */
  const FLIP =
    'main :is([data-testid=task], [data-section-id], [data-flip], [data-testid=area-column-section], [data-routine-group] > :is([data-habit-id], [data-routine-id]))';
  /** Routines side by side: Today's circles (TodayRoutines) */
  const ACROSS = '[data-routine-row]';
  const slideX = (px: number) => ({ transform: px ? `translateX(${px}px)` : 'none' });
  /**
   * `change` moves the rows (a margin, at once); those that moved glide from
   * where they were to where they are now, by a transform. The room can move on every frame
   * while a finger sweeps over the rows: a row still gliding glides on from where it is, at its
   * speed (glideToRest; added onto those still running, Chrome played them on the main thread,
   * kZqxBaSm; started over at rest each time, they never got anywhere). A row in a section that
   * moved glides with it: only by what it moved within the section (glided by both, a row in the
   * next section started out twice as far away).
   */
  function flipGap(change: () => void) {
    const els = [...document.querySelectorAll<HTMLElement>(FLIP)].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.bottom > -200 && r.top < innerHeight + 200;
    });
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const before = new Map(els.map((e) => [e, e.getBoundingClientRect()]));
    change();
    if (reducedMotion()) return;
    // (The glides running are the same before and after: the difference is the change's.)
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const moved = new Map(
      els.map((e) => {
        const [was, now] = [before.get(e)!, e.getBoundingClientRect()];
        return [e, { x: was.left - now.left, y: was.top - now.top }];
      }),
    );
    for (const e of els) {
      const outer = e.parentElement?.closest<HTMLElement>(FLIP);
      const by = (outer && moved.get(outer)) ?? { x: 0, y: 0 };
      const dx = moved.get(e)!.x - by.x;
      const dy = moved.get(e)!.y - by.y;
      // (Circles part sideways, everything else up and down; never both at once.)
      if (Math.abs(dx) >= 0.5 && e.closest(ACROSS)) {
        glideToRest(e, 'transform', dx, slideX, gapMs(), 'tx');
        continue;
      }
      if (Math.abs(dy) < 0.5) continue;
      // (In and out from rest: eased out, its first frame was a 10 px step.)
      // (By transform, as the rows' own moves: their `translate` is a hold's, a new task's card
      // holding them as it unfolds, and composes with it.)
      glideToRest(
        e,
        'transform',
        dy,
        (px) => ({ transform: px ? `translateY(${px}px)` : 'none' }),
        gapMs(),
      );
    }
  }
  /** Where `el` is laid out: without the glides it and the sections around it are in the middle of */
  function laidTop(el: HTMLElement) {
    let top = el.getBoundingClientRect().top;
    for (
      let e: HTMLElement | null = el;
      e;
      e = e.parentElement?.closest<HTMLElement>(FLIP) ?? null
    ) {
      const style = getComputedStyle(e);
      // Its hold (`translate`) and its glide (the runtime's `transform`, flipGap): both aside. (The
      // glide alone left in, the new task's outline showed first at the rows' place mid-glide,
      // 52 px off, and glided over: fab-follow.spec.)
      top -= parseFloat(style.translate.split(' ')[1] ?? '0') || 0;
      top -= style.transform === 'none' ? 0 : new DOMMatrix(style.transform).m42;
    }
    return top;
  }
  /** The same from the left: a circle glides sideways as the ones before it part */
  function laidLeft(el: HTMLElement) {
    const { transform } = getComputedStyle(el);
    const glide = transform === 'none' ? 0 : new DOMMatrix(transform).m41;
    return el.getBoundingClientRect().left - glide;
  }
  /** `a` is right above `b`: it ends before `b` starts, in the same column */
  function stacked(a: HTMLElement, b: HTMLElement) {
    const [ra, rb] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return (
      laidTop(a) + a.offsetHeight <= laidTop(b) + 1 &&
      ra.left < rb.right - 1 &&
      rb.left < ra.right - 1
    );
  }
  /**
   * The room as `el`'s margin: margins collapse with the neighbour's (the row above; below the
   * last row of a section, the next heading's top margin), or not (flex), so what it makes is
   * measured and the margin set to make it right.
   */
  function setRoom(el: HTMLElement, side: 'marginTop' | 'marginBottom') {
    if (side === 'marginTop') {
      // Between two rows (or cards): the space between them is the room (it holds their spacing).
      let prev = el.previousElementSibling;
      while (prev instanceof HTMLElement && prev.hidden) prev = prev.previousElementSibling;
      // (Not right above it: a grid of two columns' cards, Routines' Month on phones.)
      const above = prev instanceof HTMLElement && stacked(prev, el);
      // A grid's row of several cards: they all move down with it, so none of them stretches
      // into the room (the grid's rows are as tall as their tallest card).
      const grid = el.parentElement;
      if (!above && grid && getComputedStyle(grid).display === 'grid') {
        const top = laidTop(el);
        besides = [...grid.children].filter(
          (b): b is HTMLElement =>
            b instanceof HTMLElement && b !== el && Math.abs(laidTop(b) - top) < 1,
        );
      }
      el.style[side] = `${room}px`;
      for (const b of besides) b.style.marginTop = `${room}px`;
      if (!above || !(prev instanceof HTMLElement)) return;
      const got = laidTop(el) - (laidTop(prev) + prev.offsetHeight);
      if (Math.abs(got - room) > 0.5) el.style[side] = `${2 * room - got}px`;
      return;
    }
    // Under the last row of a section: the room comes on top of the space before what follows
    // (the next section's heading, whose top margin collapses with it). On a board, only what
    // follows in its column: the next column's first row didn't move, and the room came out twice.
    const column = el.closest('[data-board-column]');
    const items = [...document.querySelectorAll<HTMLElement>(`${ROW}, ${HEADING}`)].filter(
      (e) => !e.hidden,
    );
    const next = items[items.indexOf(el) + 1];
    const after = next && (!column || column.contains(next)) ? next : null;
    const before = after ? laidTop(after) : 0;
    el.style[side] = `${room}px`;
    if (!after) return;
    const added = laidTop(after) - before;
    if (Math.abs(added - room) > 0.5) el.style[side] = `${2 * room - added}px`;
  }
  /**
   * The outline's size at `el`: a one-line row's, on a board too (its cards are plain rows; the
   * smallest card's in the column was two rows high where every title there wraps), and the room
   * around it
   */
  function roomAt(el: HTMLElement, rows: HTMLElement[]) {
    const row = el.closest(ACROSS);
    // Among circles: one of them, as wide as its cell with the gap after it.
    if (row) {
      const room = el.offsetWidth + (parseFloat(getComputedStyle(row).columnGap) || 0);
      return { height: roundOf(el), card: false, round: true, room };
    }
    const card = !!el.closest('[data-board-column]');
    // (Both in px: registered lengths, layout.css.)
    const style = getComputedStyle(el);
    const px = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
    const height = px('--row-line') + px('--task-row-pt') + px('--task-row-pb');
    // (Cards keep a little space between them.)
    const space = card && rows[0] ? parseFloat(getComputedStyle(rows[0]).marginBottom) || 0 : 0;
    return { height, card, round: false, room: height + 2 * space + 2 * GHOST_INSET };
  }
  /** How big a circle is in its cell (the last one's, + New, is in its button) */
  const roundOf = (cell: HTMLElement) =>
    cell.querySelector<HTMLElement>('.rounded-full')?.offsetHeight ?? cell.offsetWidth;
  /** Opens the room above `el` (or below it); `rows` are the rows it's among, for the sizes. */
  function openGap(el: HTMLElement, side: Side, rows: HTMLElement[]) {
    if (gapAt?.el === el && gapAt?.side === side) return;
    flipGap(() => {
      if (gapAt) gapAt.el.style[gapAt.side] = '';
      clearBesides();
      const size = roomAt(el, rows);
      ghost = { height: size.height, card: size.card, round: size.round };
      room = size.room;
      // The habits block: the room at its end, inside it (its own padding: nothing collapses).
      if (side === 'paddingBottom' || side === 'marginLeft') el.style[side] = `${room}px`;
      else setRoom(el, side);
      gapAt = { el, side };
    });
    spot++;
  }
  /** Closes the room (`instant`: in this frame, as the new task's card takes its place). */
  function closeGap(instant = false) {
    if (!gapAt) return;
    const { el, side } = gapAt;
    gapAt = null;
    const were = besides;
    besides = [];
    const clear = () => {
      el.style[side] = '';
      for (const b of were) b.style.marginTop = '';
    };
    spots = null;
    atSpot = null;
    if (instant) clear();
    else flipGap(clear);
  }
  const ROW = 'main [data-testid=task][data-task-id]';
  const HEADING = 'main [data-section-heading][data-section-id]';
  /** A board: where a column's cards start, or a list's section's in an area's column (its value:
   * the section) */
  const START = 'main [data-add-start]';
  /** The completed ones in their section at the end, a board's in their column */
  const DONE = ':is([data-testid=completed-section], [data-testid=completed-column])';
  /** What an empty list says to start with (EmptyList), or an empty Today, tag, … (SmartEmpty) */
  const EMPTY =
    'main :is([data-testid=empty-list], [data-testid=empty-view], [data-testid=empty-today-done])';
  /** The rows shown in `el`: not those the filter hides (OLyuWU5R: a section whose rows are all
   * hidden is empty, and gets its own spot under its heading). */
  const rowsIn = (el: Element | null | undefined) =>
    el ? [...el.querySelectorAll<HTMLElement>(':scope > [data-testid=task]:not([hidden])')] : [];
  /** What scrolls `el` up and down, if anything does (in the list) */
  function scrolls(el: HTMLElement, memo: Map<HTMLElement, HTMLElement | null>) {
    const path: HTMLElement[] = [];
    let found: HTMLElement | null = null;
    for (let e = el.parentElement; e && e.tagName !== 'MAIN'; e = e.parentElement) {
      if (memo.has(e)) {
        found = memo.get(e)!;
        break;
      }
      path.push(e);
      const { overflowY } = getComputedStyle(e);
      if (overflowY === 'auto' || overflowY === 'scroll') {
        found = e;
        break;
      }
    }
    for (const e of path) memo.set(e, found);
    return found;
  }
  /**
   * A spot the new task can go: where the room opens for it, and where the finger aims for it, as
   * the list was laid out without any room (`mid`, while its scroller is at `from`): the outline's
   * middle there, or for the top of a section, its heading's (over the heading, it goes in there).
   */
  interface Spot {
    target: ListSpot | RoutineSpot;
    el: HTMLElement;
    side: Side;
    rows: HTMLElement[];
    /** The row or heading it's by, for which column it's in */
    by: HTMLElement;
    /** Side by side: `mid` is from the left, and the scroller's place sideways */
    mid: number;
    scroller: HTMLElement | null;
    from: number;
  }
  /** The spots, measured with no room open (the rows only move aside for the room) */
  let spots: Spot[] | null = null;
  /**
   * Every spot in the list: above each row, under the last row of each section, and under the
   * heading of a folded or empty one; a list with neither rows nor headings, its top, above what
   * it says to start with (rKg7H7Fu). Measured once with no room open: the spot nearest the finger
   * is chosen from where the rows are without it, not from rows that are moving aside (picked by
   * the row under the finger, the room moved the rows, which moved the spot again: it stuck behind
   * the finger and caught up in jumps).
   */
  function measureSpots(): Spot[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const memo = new Map<HTMLElement, HTMLElement | null>();
    const list: Spot[] = [];
    const add = (s: Omit<Spot, 'mid' | 'scroller' | 'from'>, edge: number | HTMLElement) => {
      const scroller = scrolls(s.el, memo);
      const mid =
        edge instanceof HTMLElement
          ? laidTop(edge) + edge.offsetHeight / 2
          : edge + roomAt(s.el, s.rows).room / 2;
      list.push({ ...s, mid, scroller, from: scroller?.scrollTop ?? scrollY });
    };
    for (const el of document.querySelectorAll<HTMLElement>(`${ROW}, ${HEADING}`)) {
      if (!el.getBoundingClientRect().height) continue;
      // Not among the completed ones: a new task isn't done (CvO3DsPp).
      if (el.closest(DONE)) continue;
      if (el.matches(HEADING)) {
        // (A board's columns: below.)
        if (el.closest('[data-board-column]')) continue;
        const own = rowsIn(el.nextElementSibling);
        // A section with rows: the room above its first one is the spot (that row's own).
        if (own.length) continue;
        const rows = rowsIn(document.querySelector('main [data-testid=task]')?.parentElement);
        const target = { section: el.dataset.sectionId! };
        add({ target, el, side: 'marginBottom', rows, by: el }, el);
        continue;
      }
      const rows = rowsIn(el.parentElement);
      // (The row shown above it: rows the filter hides in between don't count.)
      const prev = rows[rows.indexOf(el) - 1];
      const heading = el.parentElement?.previousElementSibling;
      const above = prev
        ? laidTop(prev) + prev.offsetHeight
        : heading instanceof HTMLElement && heading.matches(HEADING)
          ? heading
          : laidTop(el);
      const task = el.dataset.taskId!;
      add({ target: { task, before: true }, el, side: 'marginTop', rows, by: el }, above);
      if (rows.at(-1) === el)
        add(
          { target: { task, before: false }, el, side: 'marginBottom', rows, by: el },
          laidTop(el) + el.offsetHeight,
        );
    }
    // A board's columns with no cards, and an area's lists and sections with none.
    for (const el of document.querySelectorAll<HTMLElement>(START)) {
      const among = el.closest('[data-testid=area-column-section], [data-board-column]');
      if (among?.querySelector('[data-testid=task]:not([hidden])')) continue;
      const { addStart, addList, addDay } = el.dataset;
      const target = {
        section: addStart || null,
        ...(addList && { list: addList }),
        ...(addDay && { day: addDay }),
      };
      // (Aimed at right under its heading: the outline's middle may be past a short column's end.)
      const start = laidTop(el) - roomAt(el, []).room / 2 - 1;
      add({ target, el, side: 'paddingBottom', rows: [], by: el }, start);
    }
    const empty = document.querySelector<HTMLElement>(EMPTY);
    if (!list.length && empty?.offsetHeight)
      add(
        { target: { section: null }, el: empty, side: 'marginTop', rows: [], by: empty },
        laidTop(empty),
      );
    return list;
  }
  /** A routine on the Routines page: a card, or a row of its table or its compact list */
  const ROUTINE = 'main [data-routine-group] > :is([data-habit-id], [data-routine-id])';
  /** A routine's ID: a card's or table row's, or a compact row's (ListHabitRow) */
  const routineId = (el: HTMLElement) => el.dataset.habitId ?? el.dataset.routineId;
  /**
   * The Routines page's spots (YwdvASCZ): above each routine, under the last of each group (inside
   * its grid, as its padding: a grid's margins don't collapse, and a card in the other column
   * doesn't move), and under the heading of a group shown with none (folded, or emptied). Not
   * among the ones shared with the user or with people: a new one is shared with nobody yet.
   */
  function measureRoutineSpots(): Spot[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const memo = new Map<HTMLElement, HTMLElement | null>();
    const list: Spot[] = [];
    const add = (s: Omit<Spot, 'mid' | 'scroller' | 'from'>, edge: number) => {
      const scroller = scrolls(s.el, memo);
      const mid = edge + roomAt(s.el, s.rows).room / 2;
      list.push({ ...s, mid, scroller, from: scroller?.scrollTop ?? scrollY });
    };
    for (const grid of document.querySelectorAll<HTMLElement>('main [data-routine-group]')) {
      const rows = [...grid.children].filter(
        (e): e is HTMLElement =>
          e instanceof HTMLElement && !!routineId(e) && !!e.getBoundingClientRect().height,
      );
      const group = grid.dataset.routineGroup!;
      const among = spotsIn(group);
      if (!rows.length || !among) continue;
      rows.forEach((el, i) => {
        // The room's top: the bottom of the one above it in its column (a grid of two: not the
        // one beside it), else its own top.
        const prev = rows[i - 1];
        const top = laidTop(el);
        const above = prev && stacked(prev, el) ? laidTop(prev) + prev.offsetHeight : top;
        const target = { routine: routineId(el)!, before: true, ...among };
        add({ target, el, side: 'marginTop', rows: [el], by: el }, above);
      });
      const last = rows.at(-1)!;
      add(
        {
          target: { routine: routineId(last)!, before: false, ...among },
          el: grid,
          side: 'paddingBottom',
          rows: [last],
          by: last,
        },
        laidTop(grid) + grid.offsetHeight,
      );
    }
    for (const el of document.querySelectorAll<HTMLElement>('main [data-routine-empty]')) {
      const heading = el.firstElementChild;
      if (!(heading instanceof HTMLElement) || !el.offsetHeight) continue;
      const target = { category: el.dataset.routineEmpty! };
      add(
        { target, el, side: 'paddingBottom', rows: [heading], by: heading },
        laidTop(el) + el.offsetHeight,
      );
    }
    return list;
  }
  /** The routines above the tasks (ListHabits: Today's, a list's; on a board its first column) */
  const BLOCK = 'main [data-add-drop=habits]';
  /**
   * That block's spots: above each routine and under the last (the block's own padding, as nothing
   * collapses with it). On Today the ones done today stand after the rest, whatever their order: a
   * new one isn't done, so it goes no further down than the first of them, after the last one still
   * open (the done one's own order may be before all of these). None while it's folded.
   * Aimed at by the edge between two rows, not by where the outline shows: under the last one that
   * is past the block, over the tasks, and the end could never be reached.
   */
  function measureBlockSpots(): Spot[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const memo = new Map<HTMLElement, HTMLElement | null>();
    const list: Spot[] = [];
    for (const block of document.querySelectorAll<HTMLElement>(BLOCK)) {
      const across = block.querySelector<HTMLElement>(ACROSS);
      if (across) {
        list.push(...measureAcross(across));
        continue;
      }
      const today = !block.dataset.listId;
      const rows = [...block.querySelectorAll<HTMLElement>('[data-routine-id]')];
      const add = (
        el: HTMLElement,
        by: HTMLElement,
        before: boolean,
        mid: number,
        open?: HTMLElement,
      ) => {
        const target = {
          routine: routineId(open ?? by)!,
          before: before && !open,
          // (Today shows every list's: the new one is the user's own.)
          ...(today && { category: '' }),
        };
        const side = before ? 'marginTop' : 'paddingBottom';
        const scroller = scrolls(el, memo);
        list.push({
          target,
          el,
          side,
          rows: [by],
          by,
          mid,
          scroller,
          from: scroller?.scrollTop ?? scrollY,
        });
      };
      const done = today ? rows.findIndex((r) => r.dataset.done) : -1;
      for (const [i, row] of (done < 0 ? rows : rows.slice(0, done + 1)).entries())
        add(row, row, true, laidTop(row), i === done ? rows[i - 1] : undefined);
      const last = rows.at(-1);
      if (last && done < 0) add(block, last, false, laidTop(block) + block.offsetHeight);
    }
    return list;
  }
  /**
   * Today's routines side by side: a new one takes the place of any still open one, or of what
   * comes after the last of them (one done, or + New): not further, as it isn't done. They stay
   * where they were when one is done, so open ones may stand after it. Aimed at by its own middle.
   */
  function measureAcross(row: HTMLElement): Spot[] {
    const cells = [...row.children].filter((e): e is HTMLElement => e instanceof HTMLElement);
    const opened = cells.map((c) => !!routineId(c) && !c.dataset.done);
    const last = opened.lastIndexOf(true);
    // (All done: the new one comes first, before them.)
    const at = cells.flatMap((_, i) =>
      (last < 0 ? i === 0 : opened[i] || i === last + 1) ? [i] : [],
    );
    return at.map((i) => {
      const el = cells[i]!;
      const after = last >= 0 && i === last + 1;
      return {
        // (Today shows every list's: the new one is the user's own.)
        target: { routine: routineId(after ? cells[last]! : el)!, before: !after, category: '' },
        el,
        side: 'marginLeft',
        rows: [el],
        by: el,
        mid: laidLeft(el) + el.offsetWidth / 2,
        scroller: row,
        from: row.scrollLeft,
      };
    });
  }
  /** Where a spot's outline is now (the list may have scrolled since it was measured) */
  const midOf = (s: Spot) =>
    s.mid -
    ((s.side === 'marginLeft' ? s.scroller!.scrollLeft : (s.scroller?.scrollTop ?? scrollY)) -
      s.from);
  /** Whether a spot's outline would be on screen, within what scrolls it */
  function inSight(s: Spot, mid: number) {
    if (s.side === 'marginLeft') {
      const row = s.scroller!.getBoundingClientRect();
      return mid >= row.left && mid <= row.right;
    }
    const r = s.scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
    return mid >= Math.max(0, r.top) && mid <= Math.min(innerHeight, r.bottom);
  }
  /** How many rows there were when the spots were measured */
  let spotRows = 0;
  /** What a room can open among: the list's tasks, the Routines page's routines, the routines
   * above the tasks */
  type Among = 'tasks' | 'routines' | 'block';
  /** What the spots were measured among */
  let spotsOf: Among = 'tasks';
  /**
   * The spots: measured again while no room is open, and when rows came or went (a long list
   * renders its rows near the screen only, so scrolling brings new ones), then without the room.
   */
  function freshSpots(of: Among): Spot[] {
    const each = { tasks: ROW, routines: ROUTINE, block: `${BLOCK} [data-routine-id]` }[of];
    const rows = document.querySelectorAll(each).length;
    if (spots && gapAt && rows === spotRows && of === spotsOf) return spots;
    const open = gapAt;
    const margin = open ? open.el.style[open.side] : '';
    if (open) open.el.style[open.side] = '';
    for (const b of besides) b.style.marginTop = '';
    spots = { tasks: measureSpots, routines: measureRoutineSpots, block: measureBlockSpots }[of]();
    for (const b of besides) b.style.marginTop = margin;
    spotsOf = of;
    if (open) open.el.style[open.side] = margin;
    spotRows = rows;
    return spots;
  }
  /** Where the outline is: its room's middle, as the rows are laid out (not where they glide) */
  function lineAt(s: Pick<Spot, 'el' | 'rows'>) {
    const { el, side } = gapAt!;
    if (side === 'marginLeft') {
      const { height } = ghost;
      const face = el.querySelector<HTMLElement>('.rounded-full') ?? el;
      const top = laidTop(el) + (face.getBoundingClientRect().top - el.getBoundingClientRect().top);
      const left = laidLeft(el) - room + (el.offsetWidth - height) / 2;
      return { top: top + height / 2, left, width: height };
    }
    const top =
      side === 'marginTop'
        ? laidTop(el) - room / 2
        : side === 'paddingBottom'
          ? laidTop(el) + el.offsetHeight - room / 2
          : laidTop(el) + el.offsetHeight + room / 2;
    // Lined up with the rows it goes among (a section's are inset): an empty section's box,
    // an empty list's start, else the list's first.
    const like =
      s.rows[0] ??
      (s.el.matches(`${EMPTY}, ${START}`) ? s.el : null) ??
      (s.el.nextElementSibling instanceof HTMLElement ? s.el.nextElementSibling : null) ??
      document.querySelector<HTMLElement>('main [data-testid=task]') ??
      s.el;
    const r = like.getBoundingClientRect();
    return { top, left: r.left, width: r.width };
  }

  /**
   * The spot nearest (x, y) in the list (`routines`: among the Routines page's routines, `block`:
   * those above the tasks), `within` a part of it (a board's column): the room opens there and the
   * outline moves to it. Null: none (nothing to drop among).
   */
  function nearest(
    x: number,
    y: number,
    of?: 'tasks',
    within?: Element | null,
  ): (Spot & { target: ListSpot }) | null;
  function nearest(
    x: number,
    y: number,
    of: 'routines' | 'block',
  ): (Spot & { target: RoutineSpot }) | null;
  function nearest(
    x: number,
    y: number,
    of: Among = 'tasks',
    within?: Element | null,
  ): Spot | null {
    // The spot whose outline would be nearest the finger: in the finger's column (or the nearest
    // one, between a board's columns), among those in sight; the one it's at keeps it unless
    // another is clearly nearer, so it doesn't flip back and forth between two.
    const all = freshSpots(of);
    let best: Spot | null = null;
    let bestD = Infinity;
    for (const pass of [true, false]) {
      for (const s of all) {
        if (!s.by.isConnected || (within && !within.contains(s.by))) continue;
        const mid = midOf(s);
        if (pass && !inSight(s, mid)) continue;
        const r = s.by.getBoundingClientRect();
        const dx = s.side === 'marginLeft' ? 0 : Math.max(0, r.left - x, x - r.right);
        const off = s.side === 'marginLeft' ? mid - x : mid - y;
        const d = 10 * dx + Math.abs(off) - (s === atSpot ? 6 : 0);
        if (d < bestD) [best, bestD] = [s, d];
      }
      if (best) break;
    }
    if (!best) return null;
    atSpot = best;
    openGap(best.el, best.side, best.rows);
    line = lineAt(best);
    return best;
  }
  /** The new task's outline coming in, a moment after the rows start to part */
  function ghostIn(node: Element) {
    if (reducedMotion()) return fade(node, { duration: MOTION.fade });
    // (By `scale`, as `transform` is its glide's.)
    return {
      duration: MOTION.move,
      delay: 45,
      easing: cubicOut,
      css: (t: number) => `opacity:${t};scale:${0.96 + 0.04 * t}`,
    };
  }
  /**
   * The outline glides to the spot the room moved to, by a transform from where it was drawn
   * (its `top` changes at once). The list scrolling under it, it moves with the rows. Glides just
   * like the rows (flipGap): same easing, taken over from where it is at each move (eased out and
   * started over at each move, it ran ahead of the rows and over them).
   */
  let ghostEl = $state<HTMLElement>();
  let ghostWas: { top: number; left: number; round: boolean } | null = null;
  $effect.pre(() => {
    void spot;
    const r = ghostEl?.getBoundingClientRect();
    // (`data-round`: as it's drawn still, not as it's about to be.)
    ghostWas = r ? { top: r.top, left: r.left, round: 'round' in ghostEl!.dataset } : null;
  });
  $effect(() => {
    void spot;
    const el = ghostEl;
    if (!el || ghostWas === null) return;
    const was = ghostWas;
    untrack(() => {
      // (The glides running are the same before and after: the difference is the move's.)
      const r = el.getBoundingClientRect();
      if (reducedMotion()) return;
      // From a row to a circle or back it's another shape: it comes in there, it doesn't glide.
      if (was.round !== ghost.round) {
        settle(el);
        play(el, {
          key: 'add-ghost',
          kind: 'enter',
          from: { ...REST, opacity: 0 },
          to: REST,
          duration: MOTION.fade,
          delay: 0,
          curve: CURVES.out,
        });
        return;
      }
      const [dx, dy] = [was.left - r.left, was.top - r.top];
      if (ghost.round) {
        if (Math.abs(dx) >= 0.5) glideToRest(el, 'transform', dx, slideX, gapMs(), 'tx');
        return;
      }
      if (Math.abs(dy) < 0.5) return;
      glideToRest(
        el,
        'transform',
        dy,
        (px) => ({ transform: px ? `translateY(${px}px)` : 'none' }),
        gapMs(),
      );
    });
  });
  return {
    get line() {
      return line;
    },
    set line(v) {
      line = v;
    },
    get ghost() {
      return ghost;
    },
    /** The room's height, while it's open */
    get size() {
      return room;
    },
    /** Where the room is open, if it is */
    get gapAt() {
      return gapAt;
    },
    get atSpot() {
      return atSpot;
    },
    set atSpot(s) {
      atSpot = s;
    },
    get ghostEl() {
      return ghostEl;
    },
    set ghostEl(el) {
      ghostEl = el;
    },
    nearest,
    openGap,
    closeGap,
    lineAt,
    ghostIn,
  };
}
