import { tick } from 'svelte';
import { CURVES, REST } from './motion/runtime/plan.js';
import { ownerOf, play as playMotion, type Playing } from './motion/runtime/play.js';
import { slowed } from './animation-speed.js';
import { labelMotion } from './motion-label.js';
import { hiddenBelow } from './keyboard.svelte.js';
import { flushClamps } from './title-clamp.js';
import {
  MOTION,
  cardBusy,
  flashTask,
  flushLifts,
  reducedMotion,
  revealRow,
  rowHeld,
  regrouped,
  rowMayCome,
  setBeforeFold,
} from './motion.svelte.js';

/**
 * Rows that change place when the tasks change (a new date or priority in a sorted view, a pin,
 * a sync that reorders): they glide from where they were to where they are now (FLIP), instead of
 * jumping, and one that moved far is lit once it's there. Rows coming and going animate their own
 * way (motion.svelte.ts); switching views stays instant.
 *
 * This is where all of a list's rows and blocks move when its
 * layout changes, also when rows come and go and when sections and subtasks fold (measured before
 * the fold by `markGroupFold`): what's there before and after glides, a row that came is uncovered
 * (`revealRow`), one that goes is lifted out and covered by its own transition (`liftOut`).
 */

/** What's shown (null: don't glide now, e.g. while dragging); a change of it means another view */
let shown: () => string | null = () => null;
export function setFlipContext(fn: () => string | null) {
  shown = fn;
}

/** Our motions still running, so a new change starts from where a row is drawn now */
const running = new WeakMap<Element, Playing>();

type Spot = { el: HTMLElement; x: number; y: number; h: number };

/** The rows, the cards open in place and the blocks between them (`data-flip`) */
const FLIP_ITEMS =
  'main [data-testid=task][data-task-id], main [data-place-card][data-task-id], main [data-flip]';

function keyOf(el: HTMLElement) {
  if (el.dataset.flip) return `block:${el.dataset.flip}`;
  if (el.hasAttribute('data-place-card')) return `card:${el.dataset.taskId}`;
  return el.dataset.taskId ?? `section:${el.dataset.sectionId}`;
}

/**
 * Whether it's measured before a change: of the rows only those on or near the screen
 * (`data-near`, lib/near.ts; or drawn in full for now, `drawn` in motion/measure.svelte.ts, which
 * may be before they got it), and the cards and blocks: what a change from far away brings into
 * sight is uncovered where it lands, as one that came. Measuring all of a long list's rows before
 * every data change took a phone ~10 ms (QvUVQ7Jy). (Checked here, not by a selector: one on the
 * style attribute made the browser read every row's.)
 */
const drawnNow = (el: HTMLElement) =>
  el.hasAttribute('data-place-card') ||
  el.hasAttribute('data-flip') ||
  'near' in el.dataset ||
  (el.hasAttribute('style') && !!el.style.contentVisibility);

/** What's measured before a change: where they are, and every element there was (`known`) */
type Snapshot = { spots: Map<string, Spot>; known: Set<Element> };

function snapshot(): Snapshot {
  const all = [...document.querySelectorAll<HTMLElement>(FLIP_ITEMS)];
  return { spots: measure(all.filter(drawnNow)), known: new Set(all) };
}

/** A row drawn now (`drawnNow` without the blocks and cards, which are few and always measured) */
const rowDrawn = (el: HTMLElement) =>
  !el.hasAttribute('data-place-card') &&
  !el.hasAttribute('data-flip') &&
  ('near' in el.dataset || (el.hasAttribute('style') && !!el.style.contentVisibility));

/**
 * Where they are after the change: the rows from the first drawn one to the last (a row brought
 * there from far away lies among them), and on past each end until one lies out of sight (a row
 * sorted to the very top, or pulled up from below the drawn ones, has no `data-near` yet); the
 * blocks and cards, those measured before, and those that came. Not the far rows of a long list,
 * which nobody sees (each a rect read, lmpxz4Nw: 232 ms forced per glide on a desktop board).
 * No row drawn: all.
 */
function measureAfter({ spots, known }: Snapshot): Map<string, Spot> {
  const all = [...document.querySelectorAll<HTMLElement>(FLIP_ITEMS)];
  let first = -1;
  let last = -1;
  all.forEach((el, i) => {
    if (!rowDrawn(el)) return;
    if (first < 0) first = i;
    last = i;
  });
  if (first < 0) return measure(all);
  const bottom = innerHeight + hiddenBelow();
  while (first > 0) {
    const r = all[first - 1]!.getBoundingClientRect();
    first--;
    if (r.height && r.bottom < 0) break;
  }
  while (last < all.length - 1) {
    const r = all[last + 1]!.getBoundingClientRect();
    last++;
    if (r.height && r.top > bottom) break;
  }
  const was = new Set<Element>();
  for (const spot of spots.values()) was.add(spot.el);
  return measure(
    all.filter(
      (el, i) =>
        (i >= first && i <= last) ||
        el.hasAttribute('data-place-card') ||
        el.hasAttribute('data-flip') ||
        was.has(el) ||
        !known.has(el),
    ),
  );
}

function measure(items: Iterable<HTMLElement>): Map<string, Spot> {
  const spots = new Map<string, Spot>();
  const seen = new Set<string>();
  // Rows, and section headings (a row moving into another section moves the headings between).
  for (const el of items) {
    // (Going: lifted out of the layout, it doesn't move with it.)
    if (el.hasAttribute('data-leaving-row')) continue;
    const id = keyOf(el);
    // Shown twice (it shouldn't be): leave it alone.
    if (seen.has(id)) {
      spots.delete(id);
      continue;
    }
    seen.add(id);
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    spots.set(id, { el, x: r.left, y: r.top, h: r.height });
  }
  return spots;
}

/** Applies `update` (new data); rows that moved because of it glide to their new place. */
export function flipRows(update: () => void) {
  const key = shown();
  if (!key || reducedMotion() || document.hidden) return update();
  const before = pending ?? snapshot();
  update();
  void tick().then(() => play(before, key, true));
}

/** A snapshot taken for a change about to happen (`flipNext`), not played yet */
let pending: Snapshot | null = null;

/**
 * Measures now, for a change of the layout about to happen that isn't new data
 * (a section or subtasks folding, the filter), and plays it once Svelte has shown it.
 */
function flipNext() {
  const key = shown();
  if (!key || reducedMotion() || document.hidden || pending) return;
  const before = snapshot();
  pending = before;
  void tick().then(() => {
    if (pending === before) pending = null;
    play(before, key, false);
  });
}
setBeforeFold(flipNext);

/**
 * The rows that changed places with others (in the page's order): all but the most that kept
 * their order (the longest run in order). Rows that only slid, as something above them grew or
 * shrank (a card closing into its row), aren't among them.
 */
export function reordered(before: Map<string, Spot>, after: Map<string, Spot>): Set<string> {
  const rank = new Map([...before.keys()].map((id, i) => [id, i]));
  const ids = [...after.keys()].filter((id) => rank.has(id));
  // Longest increasing run of the old ranks, in the new order (patience sorting).
  const tails: number[] = [];
  const prev: number[] = [];
  ids.forEach((id, i) => {
    const r = rank.get(id)!;
    let [lo, hi] = [0, tails.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rank.get(ids[tails[mid]!]!)! < r) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const moved = new Set(ids);
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i]!) moved.delete(ids[i]!);
  return moved;
}

/** `data`: new data was shown (a row that moved far was moved, not just pushed by a fold) */
function play(snap: Snapshot, key: string, data: boolean) {
  if (shown() !== key) return;
  const before = snap.spots;
  // (Rows going this update: out of the layout first, and the titles of those that came cut.)
  flushClamps();
  flushLifts();
  // Where they are now, without our transforms still running.
  for (const { el } of before.values()) {
    running.get(el)?.cancel();
    running.delete(el);
  }
  const after = measureAfter(snap);
  // …nor another motion's (a fold's follower glide started in this same update): where the layout
  // has them, or the glide that takes over from that one starts off by its offset (the list's add
  // line jumped 130 px up as a new task's place folded away, then glided back down).
  for (const spot of after.values()) {
    const drawn = ownerOf(spot.el)?.playing.drawn();
    if (!drawn) continue;
    spot.x -= drawn.tx;
    spot.y -= drawn.ty;
  }
  // (Down to where the screen ends: a new task's row comes as the keyboard goes away.)
  const view = { top: 0, bottom: innerHeight + hiddenBelow() };
  const seen = (y: number, h: number) => y + h > view.top && y < view.bottom;
  const moved = data ? reordered(before, after) : new Set<string>();
  // What moves, read all first and then written (each motion started before the next row was read
  // forced a layout, lmpxz4Nw).
  const reveals: Spot[] = [];
  const glides: { id: string; now: Spot; was: Spot; column: HTMLElement | null }[] = [];
  for (const [id, now] of after) {
    const was = before.get(id);
    const taskId = now.el.dataset.taskId;
    // Came (or came back as another element: checked off, into Completed): uncovered where it is.
    // Moved to another section, it glides there from where its old row was.
    if (!was || (was.el !== now.el && !(taskId && regrouped(taskId)))) {
      if (seen(now.y, now.h) && !(taskId && cardBusy(taskId)) && rowMayCome(taskId ?? ''))
        reveals.push(now);
      continue;
    }
    if (taskId && rowHeld(taskId)) continue;
    const [dx, dy] = [was.x - now.x, was.y - now.y];
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    // Out of sight before and after: nothing to see.
    if (!seen(was.y, was.h) && !seen(now.y, now.h)) continue;
    glides.push({ id, now, was, column: now.el.closest<HTMLElement>('[data-column-scroll]') });
  }
  // (A row that came back as another element may still be moving: from where it's laid out.)
  for (const { now } of glides) running.get(now.el)?.cancel();
  // Whether each board column scrolls, before what glides counts for it: all read, then quieted.
  const columns = new Set<HTMLElement>();
  for (const { column } of glides) if (column) columns.add(column);
  for (const column of [...columns].filter(scrollsAlready)) columns.delete(column);
  for (const column of columns) quietColumn(column);
  for (const now of reveals) {
    running.get(now.el)?.cancel();
    running.set(now.el, revealRow(now.el, now.h));
  }
  const far: string[] = [];
  for (const { id, now, was } of glides) {
    const [dx, dy] = [was.x - now.x, was.y - now.y];
    labelMotion(now.el, 'row-flip');
    // (Through the motion runtime: a row still being uncovered keeps its fade as it moves.)
    const a = playMotion(
      now.el,
      {
        key: id,
        kind: 'move',
        from: { ...REST, tx: dx, ty: dy },
        to: REST,
        duration: MOTION.move,
        delay: 0,
        curve: CURVES.out,
      },
      { keep: false, name: 'row-flip', drawn: { x: was.x, y: was.y } },
    );
    running.set(now.el, a);
    const isFar = Math.abs(dy) > now.h * 2.5;
    // Going far, it passes over the rows making room: drawn over them, on the list's ground.
    if (isFar) {
      if (moved.has(id)) far.push(id);
      now.el.style.zIndex = '1';
      now.el.style.backgroundColor = 'var(--background)';
    }
    const done = () => {
      if (running.get(now.el) === a) running.delete(now.el);
      if (!isFar) return;
      now.el.style.removeProperty('z-index');
      now.el.style.removeProperty('background-color');
    };
    void a.finished.then(done);
  }
  // The one that was moved (the others only make room, or close a gap): lit once it's there.
  if (far.length && far.length <= 2)
    setTimeout(() => far.forEach((id) => flashTask(id)), slowed(MOTION.move));
}

/**
 * A column that's left as it is (`quietColumn`): quiet already while a card closes there
 * (motion.svelte.ts quietBars), or it scrolls (and isn't quiet now, which hides that).
 */
const scrollsAlready = (column: HTMLElement) =>
  'quietBars' in column.dataset ||
  (!quietTimers.has(column) && column.scrollHeight > column.clientHeight + 1);

/** Each quiet board column's timer (quietColumn) */
const quietTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/**
 * A board's column that doesn't scroll (now that its rows have changed) shows no scrollbar while
 * they glide: drawn where they were (a row checked off, the ones below it still lower down), they
 * counted for what it could scroll, and a scrollbar flashed in for a moment. Its room stays
 * (scrollbar-gutter), so nothing rewraps.
 */
function quietColumn(column: HTMLElement) {
  clearTimeout(quietTimers.get(column));
  column.style.overflowY = 'hidden';
  quietTimers.set(
    column,
    setTimeout(
      () => {
        quietTimers.delete(column);
        column.style.removeProperty('overflow-y');
      },
      slowed(MOTION.move) + 50,
    ),
  );
}
