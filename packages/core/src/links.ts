import { coldPath } from './cold-path';
import { fromShortId, shortId } from './ids';

/**
 * How tasks and lists show in links (and in the CLI): the last 8 characters of their Base62 ID.
 * That's about 47 random bits, plenty within one user's data; a device finds the record in its
 * own copy (LinkIndex), since the server can't. The last characters, not the first: the first
 * digit of a 128-bit number in Base62 is only ever 0 to 7.
 */
export const LINK_CODE_LENGTH = 8;

/** Codes as worked out before (Base62 of a 128-bit number takes a while, for 100k tasks) */
const codes = new Map<string, string>();

export function linkCode(id: string): string {
  let c = codes.get(id);
  if (c === undefined) {
    c = shortId(id).slice(-LINK_CODE_LENGTH);
    // Bounded, in case IDs keep coming (a long session with lots of churn).
    if (codes.size > 1_000_000) codes.clear();
    codes.set(id, c);
  }
  return c;
}

const CODE = new RegExp(`^[0-9A-Za-z]{${LINK_CODE_LENGTH}}$`);

/** A task in the index: its ID, its list, and the IDs it had before it was moved. */
export interface LinkTask {
  id: string;
  listId: string;
  formerIds?: readonly string[];
}

/**
 * Finds tasks and lists by link code. A moved task is a new record (moveItem), so links to the
 * one it was copied from still find it through `formerIds`. Should two records ever share a code,
 * their links use the full 22-character ID instead, which this reads too.
 *
 * Kept up to date task by task (`changeTask`): the view's one index is built once (from the tasks
 * as they are when first asked) and then changed with each task that comes, goes or moves, not
 * built again after every change (hcelZL42; building it took ~36 ms of a tap at 20,000 tasks on
 * an Android emulator, VumdnOAA).
 */
export class LinkIndex {
  /** Task IDs, current and former, by code */
  readonly #tasks = new Map<string, string[]>();
  /**
   * Who each ID (current or former) stands for: the task itself, or the tasks it was moved to
   * (one ID, or a set of them)
   */
  readonly #claims = new Map<string, string | Set<string>>();
  readonly #listOf = new Map<string, string>();
  readonly #lists = new Map<string, string[]>();
  readonly #listIds = new Set<string>();
  readonly #filters = new Map<string, string[]>();
  readonly #filterIds = new Set<string>();

  #source: {
    tasks: Iterable<LinkTask> | null;
    lists: Iterable<{ id: string }> | null;
    filters: Iterable<{ id: string }> | null;
  };

  /**
   * Built when first asked, each kind on its own: most views of the data never are. `tasks` is read
   * then, so changes before that needn't be told (`changeTask`).
   */
  constructor(
    tasks: Iterable<LinkTask>,
    lists: Iterable<{ id: string }>,
    filters: Iterable<{ id: string }> = [],
  ) {
    this.#source = { tasks, lists, filters };
  }

  #buildTasks() {
    const tasks = this.#source.tasks;
    if (!tasks) return;
    this.#source.tasks = null;
    // (Once: after that it's kept up to date by changeTask.)
    coldPath('link codes', () => {
      for (const t of tasks) this.#put(t);
    });
  }

  /**
   * A task came (`before` undefined), went (`after` undefined), moved to another list or has other
   * former IDs. Nothing to do while the tasks aren't indexed yet: they're read when first asked.
   */
  changeTask(before: LinkTask | undefined, after: LinkTask | undefined) {
    if (this.#source.tasks) return;
    if (before) {
      this.#listOf.delete(before.id);
      this.#unclaim(before.id, before.id);
      for (const old of before.formerIds ?? []) this.#unclaim(old, before.id);
    }
    if (after) this.#put(after);
  }

  /** The lists (or the saved filters) now: read again when next asked */
  setLists(lists: Iterable<{ id: string }>) {
    this.#source.lists = lists;
    this.#lists.clear();
    this.#listIds.clear();
  }
  setFilters(filters: Iterable<{ id: string }>) {
    this.#source.filters = filters;
    this.#filters.clear();
    this.#filterIds.clear();
  }

  #put(t: LinkTask) {
    this.#listOf.set(t.id, t.listId);
    this.#claim(t.id, t.id);
    for (const old of t.formerIds ?? []) this.#claim(old, t.id);
  }

  #claim(id: string, by: string) {
    const had = this.#claims.get(id);
    if (had === undefined) {
      this.#claims.set(id, by);
      add(this.#tasks, linkCode(id), id);
    } else if (typeof had === 'string') {
      if (had !== by) this.#claims.set(id, new Set([had, by]));
    } else had.add(by);
  }

  #unclaim(id: string, by: string) {
    const had = this.#claims.get(id);
    if (had === undefined) return;
    if (typeof had !== 'string') {
      had.delete(by);
      if (had.size === 1) this.#claims.set(id, [...had][0]!);
      return;
    }
    if (had !== by) return;
    this.#claims.delete(id);
    const c = linkCode(id);
    const ids = this.#tasks.get(c)!.filter((x) => x !== id);
    if (ids.length) this.#tasks.set(c, ids);
    else this.#tasks.delete(c);
  }

  /**
   * The task an ID stands for: a task of its own wins; of the copies it was moved to, the one
   * with the smallest ID
   */
  #resolve(id: string): string | null {
    const had = this.#claims.get(id);
    if (had === undefined) return null;
    if (typeof had === 'string') return had;
    if (had.has(id)) return id;
    let min: string | null = null;
    for (const x of had) if (min === null || x < min) min = x;
    return min;
  }

  #buildLists() {
    const lists = this.#source.lists;
    if (!lists) return;
    this.#source.lists = null;
    for (const l of lists) {
      this.#listIds.add(l.id);
      add(this.#lists, linkCode(l.id), l.id);
    }
  }

  #buildFilters() {
    const filters = this.#source.filters;
    if (!filters) return;
    this.#source.filters = null;
    for (const f of filters) {
      this.#filterIds.add(f.id);
      add(this.#filters, linkCode(f.id), f.id);
    }
  }

  /** The code in a task's link: 8 characters, or the full ID if another one shares them. */
  taskCode = (id: string) => (this.#buildTasks(), code(this.#tasks, id));
  listCode = (id: string) => (this.#buildLists(), code(this.#lists, id));
  filterCode = (id: string) => (this.#buildFilters(), code(this.#filters, id));

  /** The task a code stands for (an 8-character code or a full ID), or null. */
  task(code: string): string | null {
    this.#buildTasks();
    if (CODE.test(code)) {
      const ids = this.#tasks.get(code);
      if (!ids) return null;
      // (A task's own ID before a former one, should they share the code.)
      const own = ids.find((id) => this.#resolve(id) === id);
      return this.#resolve(own ?? ids[0]!);
    }
    const id = fromShortId(code);
    return (id && this.#resolve(id)) ?? null;
  }

  list(code: string): string | null {
    this.#buildLists();
    if (CODE.test(code)) return this.#lists.get(code)?.[0] ?? null;
    const id = fromShortId(code);
    return id && this.#listIds.has(id) ? id : null;
  }

  /** The saved filter a code stands for (an 8-character code or a full ID), or null. */
  filter(code: string): string | null {
    this.#buildFilters();
    if (CODE.test(code)) return this.#filters.get(code)?.[0] ?? null;
    const id = fromShortId(code);
    return id && this.#filterIds.has(id) ? id : null;
  }

  /** The list a task is in, if it's known. */
  listOf = (taskId: string) => (this.#buildTasks(), this.#listOf.get(taskId) ?? null);
}

function add(map: Map<string, string[]>, code: string, id: string) {
  const ids = map.get(code);
  if (ids) ids.push(id);
  else map.set(code, [id]);
}

function code(map: Map<string, string[]>, id: string) {
  const c = linkCode(id);
  const ids = map.get(c);
  return ids && (ids.length > 1 || ids[0] !== id) ? shortId(id) : c;
}
