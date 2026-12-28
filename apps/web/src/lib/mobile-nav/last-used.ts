import { recentTasks, type Task, type View } from '#lib/tasks.js';

/**
 * The tasks opened last on this device (`opened`, their IDs), without the one open; too few yet,
 * the recently changed ones fill up to `count`.
 *
 * `view` may be one from before the last change (lib/resting): its lists still have a task as it
 * was, `view.tasks`, which the kernel keeps up to date in place, has it as it is now. So each task
 * comes from `view.tasks`, or one task would be in here twice.
 */
export function lastUsedTasks(
  view: View,
  opened: readonly string[],
  open: string | null,
  count: number,
): Task[] {
  const shown = new Set(view.lists.map((l) => l.id));
  const ids = new Set(opened);
  const pick = (id: string) => {
    const t = view.tasks.get(id);
    return t && !t.deletedAt && shown.has(t.listId) && t.id !== open ? [t] : [];
  };
  const seen = [...ids].flatMap(pick);
  if (seen.length < count)
    for (const { id } of recentTasks(view, 2 * count)) if (!ids.has(id)) seen.push(...pick(id));
  return seen.slice(0, count);
}
