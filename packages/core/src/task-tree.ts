/**
 * Which task a subtask shows under: one rule for the view and for the repo's walks down a task's
 * subtasks (trash, move, duplicate, a list's copy), so an action touches what the user sees.
 * `parent` is a last-write-wins field, so two devices (or two members) can make two tasks each
 * other's parent at the same time; the rule cuts such a loop, and walks down the tree it makes
 * always end (0pTdpHbX: deleting a task in a loop hung the app, duplicating one copied forever).
 */

/** What the rule reads of a task */
export interface TreeTask {
  id: string;
  listId: string;
  parent: string | null;
  deletedAt: string | null;
}

/** The parent a task's record names, if that's a task of the same list that isn't in the trash */
export function validParent<T extends TreeTask>(
  t: T,
  tasks: ReadonlyMap<string, T>,
): string | null {
  if (!t.parent || t.parent === t.id) return null;
  const p = tasks.get(t.parent);
  return p && p.listId === t.listId && !p.deletedAt ? p.id : null;
}

/**
 * The parent a task shows under: its record's, if valid, unless the parents loop back to it;
 * then the task with the smallest ID in the loop is top-level. So no task is ever its own
 * ancestor.
 */
export function shownParent<T extends TreeTask>(
  t: T,
  tasks: ReadonlyMap<string, T>,
): string | null {
  const parent = validParent(t, tasks);
  if (!parent) return null;
  const loop = [t.id];
  for (let p: string | null = parent; p;) {
    if (p === t.id) return loop.reduce((a, b) => (b < a ? b : a)) === t.id ? null : parent;
    if (loop.includes(p)) return parent; // a loop further up, not through this task
    loop.push(p);
    const next = tasks.get(p);
    p = next ? validParent(next, tasks) : null;
  }
  return parent;
}

/** Each task's subtasks by `shownParent`, in the order of `tasks`; not those in the trash. */
export function subtasksOf<T extends TreeTask>(tasks: ReadonlyMap<string, T>): Map<string, T[]> {
  const kids = new Map<string, T[]>();
  for (const t of tasks.values()) {
    if (t.deletedAt) continue;
    const parent = shownParent(t, tasks);
    if (!parent) continue;
    const of = kids.get(parent);
    if (of) of.push(t);
    else kids.set(parent, [t]);
  }
  return kids;
}
