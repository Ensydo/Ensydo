import { reorder, type Section, type Task } from '#lib/tasks.js';
import { PINNED } from '#lib/arrange.js';

/** The drag group of tasks without a section (an empty ID counts as none for dnd-kit). */
export const NO_SECTION = 'no-section';
/** The drag group of a board's Completed column: its cards can be dragged into a section. */
export const DONE = 'done';
/**
 * Prefix of a section's drop area (`in:<group>`): its own ID, not the section's, which is taken by
 * the section's heading (dragged to reorder the sections) and accepts no tasks.
 */
export const INTO = 'in:';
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

/**
 * Where a task let go in a part goes: its index among the part's `rows` as they are now, without
 * the `dragged` ones. `shown` is the part in the drag's order, frozen when the drag began, so the
 * place goes by the row it was let go above (else the one below which it is): what synced in or
 * left meanwhile doesn't shift it.
 */
export function placeIn(
  rows: readonly string[],
  shown: readonly string[],
  id: string,
  dragged: ReadonlySet<string>,
): number {
  const rest = rows.filter((x) => !dragged.has(x));
  const index = new Map(rest.map((x, i) => [x, i]));
  const at = shown.indexOf(id);
  for (let i = at + 1; i < shown.length; i++) {
    const to = index.get(shown[i]!);
    if (to !== undefined) return to;
  }
  for (let i = at - 1; i >= 0; i--) {
    const to = index.get(shown[i]!);
    if (to !== undefined) return to + 1;
  }
  return rest.length;
}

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
