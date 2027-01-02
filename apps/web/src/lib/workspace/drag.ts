import { reorder, type Section, type Task } from '#lib/tasks.js';
import { PINNED } from '#lib/arrange.js';
import type { MoveDir } from '#lib/move-key.js';
import { REFUSES_DROPS } from './group-drop.js';

/** The drag group of tasks without a section (an empty ID counts as none for dnd-kit). */
export const NO_SECTION = 'no-section';
/** The drag group of a board's Completed column: its cards can be dragged into a section. */
export const DONE = 'done';
/**
 * Prefix of a section's drop area (`in:<group>`): its own ID, not the section's, which is taken by
 * the section's heading (dragged to reorder the sections) and accepts no tasks.
 */
export const INTO = 'in:';
/** …and over the events at the top of a day's column (DayEventsDrop) */
export const EVENTS = 'events:';
/** The drop target that checks a task off (the list's Completed section, the board's column) */
export const COMPLETE = 'complete';
/**
 * In a list (not on a board), dragging a task this far to the right makes it a subtask of the
 * task above where it is; less, and it's an ordinary move.
 */
export const NEST_PX = 40;

/**
 * A subtask dragged (AXXbbzD0) and let go where it started, right below the task it's under:
 * dragged this far to the left it goes out of its parent there; less, it stays a subtask.
 */
export const UNNEST_PX = 20;

/**
 * Whether a dragged subtask stays one: let go in the place it started at (`start`, the drag order
 * then; `ids` now) without being dragged `UNNEST_PX` to the left. Anywhere else it's out.
 */
export function staysNested(start: DragIds | null, ids: DragIds, id: string, dx: number) {
  if (!start || dx <= -UNNEST_PX) return false;
  const keyOf = (all: DragIds) => Object.keys(all).find((k) => all[k]!.includes(id));
  const key = keyOf(ids);
  return !!key && key === keyOf(start) && ids[key]!.indexOf(id) === start[key]!.indexOf(id);
}

/**
 * A subtask dragged out of its parent is over another section than the one it was drawn in (its
 * top task's): let go, it stays a subtask there (3sjHeZGe). Pinned isn't a section: into it, it's
 * a task of its own, pinned.
 */
export function intoOtherSection(start: DragIds | null, ids: DragIds, id: string) {
  if (!start) return false;
  const keyOf = (all: DragIds) => Object.keys(all).find((k) => all[k]!.includes(id));
  const key = keyOf(ids);
  return !!key && key !== PINNED && key !== DONE && key !== keyOf(start);
}

/**
 * The drag order with a subtask among the tasks at the top: right below `top`, the topmost task
 * it's under. Unchanged if `top` isn't in it.
 */
export function liftSubtask(ids: DragIds, id: string, top: string): DragIds {
  const key = Object.keys(ids).find((k) => ids[k]!.includes(top));
  if (!key) return ids;
  const list = ids[key]!.filter((x) => x !== id);
  list.splice(list.indexOf(top) + 1, 0, id);
  return { ...ids, [key]: list };
}

export const groupKey = (g: { section: Section | null }) => g.section?.id ?? NO_SECTION;

/** Task IDs per drag group, in order. */
export type DragIds = Record<string, string[]>;

/** The task the dragged one would become a subtask of: the one above it, if dragged far enough. */
export function nestTargetFor(
  dragIds: DragIds | null,
  id: string,
  dx: number,
  board: boolean,
  /** Several selected tasks move together; they aren't nested. */
  many = false,
): string | null {
  if (board || dx < NEST_PX || !dragIds || many) return null;
  const ids = Object.values(dragIds).find((g) => g.includes(id));
  const i = ids?.indexOf(id) ?? -1;
  return i > 0 ? ids![i - 1]! : null;
}

const withAt = (ids: string[], at: number, id: string) => [
  ...ids.slice(0, at),
  id,
  ...ids.slice(at),
];

/**
 * The drag order after a key moved a task (lib/keys-only), null: it can't go that way. `order`:
 * the groups a task can stand in as shown, top to bottom or left to right (no folded one: the task
 * would be gone from the page). `hides`: tasks the page filter hides, stepped past as if not there.
 *
 * In a list (`board` false) up and down go on into the group above or below; on a board they stay
 * in the column, and left and right go to the next one, at the same height. `sorted`: a place in a
 * group isn't the user's to choose there (dragged, the task takes its neighbour's date or
 * priority; by key that would change it unseen), so up and down only go to the next group. Out of
 * Pinned and into it goes the menu's Pin.
 */
export function keyMove(
  ids: DragIds,
  order: readonly string[],
  id: string,
  dir: MoveDir,
  {
    board = false,
    sorted = false,
    hides = () => false,
  }: { board?: boolean; sorted?: boolean; hides?: (id: string) => boolean } = {},
): DragIds | null {
  const from = order.find((k) => ids[k]?.includes(id));
  if (!from || from === DONE) return null;
  const list = ids[from]!;
  const rest = list.filter((x) => x !== id);
  const seen = list.filter((x) => x === id || !hides(x));
  const at = seen.indexOf(id);
  const step = dir === 'up' || dir === 'left' ? -1 : 1;
  const sideways = dir === 'left' || dir === 'right';
  if (sideways && !board) return null;
  const pinned = from === PINNED;
  const past = seen[at + step];
  if (!sideways && (!sorted || pinned) && past)
    return { ...ids, [from]: withAt(rest, rest.indexOf(past) + (step > 0 ? 1 : 0), id) };
  if (pinned || (!sideways && board)) return null;
  const takes = order.filter((k) => k === from || (ids[k] && k !== DONE && !REFUSES_DROPS.has(k)));
  const to = takes[takes.indexOf(from) + step];
  if (!to) return null;
  const into = ids[to]!;
  const beside = into.filter((x) => !hides(x))[at];
  const place = sideways
    ? beside
      ? into.indexOf(beside)
      : into.length
    : step < 0
      ? into.length
      : 0;
  return { ...ids, [from]: rest, [to]: withAt(into, place, id) };
}

/**
 * The dragged task right above or `below` the one it's held over, in the same group: null if it's
 * on that side already, or they aren't in one group.
 */
export function besideTarget(
  ids: DragIds,
  source: string,
  target: string,
  below: boolean,
): DragIds | null {
  const key = Object.keys(ids).find((k) => ids[k]!.includes(source));
  if (!key || source === target || !ids[key]!.includes(target)) return null;
  const isBelow = ids[key]!.indexOf(source) > ids[key]!.indexOf(target);
  if (isBelow === below) return null;
  const rest = ids[key]!.filter((x) => x !== source);
  return { ...ids, [key]: withAt(rest, rest.indexOf(target) + (below ? 1 : 0), source) };
}

/** Moves a task to the end of a group (held below a board column), out of the others. */
export function moveToEnd(dragIds: DragIds, key: string, source: string): DragIds {
  return Object.fromEntries(
    Object.entries(dragIds).map(([k, ids]) => {
      const rest = ids.filter((x) => x !== source);
      return [k, k === key ? [...rest, source] : rest];
    }),
  );
}

/** Moves a task to the start of a group (held over a grouped view's heading), out of the others. */
export function moveToStart(dragIds: DragIds, key: string, source: string): DragIds {
  return Object.fromEntries(
    Object.entries(dragIds).map(([k, ids]) => {
      const rest = ids.filter((x) => x !== source);
      return [k, k === key ? [source, ...rest] : rest];
    }),
  );
}

/**
 * The groups a task moved between from `ids` to `next` (a row dragged into another section), or
 * null when every task stayed in its group
 */
export function crossesSections(ids: DragIds, next: DragIds): string[] | null {
  const was = new Map<string, string>();
  for (const [k, list] of Object.entries(ids)) for (const id of list) was.set(id, k);
  const keys = new Set<string>();
  for (const [k, list] of Object.entries(next))
    for (const id of list) if (was.has(id) && was.get(id) !== k) keys.add(k).add(was.get(id)!);
  return keys.size ? [...keys] : null;
}

/**
 * When a task dropped between two pinned ones (their `pinnedAt`, null: none on that side) was
 * pinned, so it sorts there: the pinned ones are in the order they were pinned. Last (or alone):
 * now, unless that's before the one above it.
 */
export function pinnedBetween(before: string | null, after: string | null, now: number): string {
  const b = before ? Date.parse(before) : null;
  const a = after ? Date.parse(after) : null;
  const ms =
    a === null ? Math.max(now, b === null ? now : b + 1) : b === null ? a - 1000 : b + (a - b) / 2;
  return new Date(Math.round(ms)).toISOString();
}

/**
 * For a `DragOverlay`'s snippet: the dragged thing's id. dnd-kit hands the snippet its source as
 * a live getter, null once the drop has ended, while the copy is still being taken down: an
 * effect's teardown in it that reads the task then got null's id, and the page went to its
 * error screen ("500", TcKGcpAc). This keeps the last id it saw.
 */
export function overlaySource() {
  let last: string | number | null = null;
  return (source: { id: string | number } | null | undefined) =>
    source ? (last = source.id) : last;
}

/**
 * A part's rows with its completed ones in their places among the open ones (`open`, in the order
 * shown). While task `moved` is dragged through them (and until saved) its stored order isn't its
 * place: it counts with the one a drop there gives it (`stored`: the part's open tasks as saved),
 * so the rows make room as they'll stay.
 */
export function withDone<T extends Pick<Task, 'id' | 'order'>>(
  open: T[],
  done: T[],
  moved: { id: string; stored: T[] } | null = null,
): T[] {
  if (!done.length) return open;
  const at = moved ? open.findIndex((t) => t.id === moved.id) : -1;
  const dropped = new Map<string, string>();
  if (moved && at >= 0) {
    // (Without the others dragged along, folded away: the place is counted without them.)
    const shown = new Set(open.map((t) => t.id));
    const among = moved.stored.filter((t) => shown.has(t.id));
    for (const u of reorder(among, moved.id, at)) dropped.set(u.id, u.order);
  }
  const rest = [...done].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  const rows: T[] = [];
  for (const t of open) {
    const order = dropped.get(t.id) ?? t.order;
    while (rest[0] && rest[0].order < order) rows.push(rest.shift()!);
    rows.push(t);
  }
  return [...rows, ...rest];
}
