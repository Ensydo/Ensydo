import type { List, Task, View } from './view';

/** Which of a list's tasks a view looks at */
export type PickFrom = 'open' | 'done' | 'all';

interface ListPick {
  open: readonly Task[] | undefined;
  done: readonly Task[] | undefined;
  key: string;
  tasks: Task[];
}

const sameItems = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The tasks a view collects from every list (Today, Upcoming, a tag, a saved filter, ...), worked
 * out per list only when that list's tasks changed: the view keeps a list's `open` and `done`
 * arrays until its tasks change, so after an edit only the edited list is looked at again. The
 * same tasks as last time come back as the very same array (not to be changed), so what is worked
 * out from it (groups, rows) needn't be again (jwrTKxzX; as Today's did first).
 *
 * One per kind of view. `key` names everything `keep` and `order` depend on besides the tasks
 * (the day, the tag, the rules): another key works everything out again.
 */
export class Picks {
  readonly #lists = new Map<string, ListPick>();
  #last: { key: string; parts: Task[][]; tasks: Task[] } | null = null;

  pick(
    view: View,
    key: string,
    keep: (t: Task, list: List) => boolean,
    {
      from = 'open',
      order,
      listKey,
    }: {
      from?: PickFrom;
      order?: (a: Task, b: Task) => number;
      /** What `keep` depends on per list besides `key` (e.g. whether someone is a member) */
      listKey?: (list: List) => string;
    } = {},
  ): Task[] {
    const parts = view.lists.map((l) =>
      this.#of(l, listKey ? `${key}\n${listKey(l)}` : key, keep, from),
    );
    const last = this.#last;
    if (last?.key === key && sameItems(last.parts, parts)) return last.tasks;
    const flat = parts.length === 1 ? parts[0]! : parts.flat();
    const tasks = order ? [...flat].sort(order) : flat;
    this.#last = { key, parts, tasks };
    return tasks;
  }

  #of(list: List, key: string, keep: (t: Task, list: List) => boolean, from: PickFrom): Task[] {
    const open = from === 'done' ? undefined : list.open;
    const done = from === 'open' ? undefined : list.done;
    const had = this.#lists.get(list.id);
    if (had && had.key === key && had.open === open && had.done === done) return had.tasks;
    const found = [...(open ?? []), ...(done ?? [])].filter((t) => keep(t, list));
    // The same tasks: the same array, so the whole view's needn't be put together again.
    const tasks = had?.key === key && sameItems(had.tasks, found) ? had.tasks : found;
    this.#lists.set(list.id, { open, done, key, tasks });
    return tasks;
  }
}
