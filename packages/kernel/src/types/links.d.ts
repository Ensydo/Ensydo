import { LINK_CODE_LENGTH } from '../data/links';
export { LINK_CODE_LENGTH };
export declare function linkCode(id: string): string;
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
export declare class LinkIndex {
  #private;
  /**
   * Built when first asked, each kind on its own: most views of the data never are. `tasks` is read
   * then, so changes before that needn't be told (`changeTask`).
   */
  constructor(
    tasks: Iterable<LinkTask>,
    lists: Iterable<{
      id: string;
    }>,
    filters?: Iterable<{
      id: string;
    }>,
  );
  /**
   * A task came (`before` undefined), went (`after` undefined), moved to another list or has other
   * former IDs. Nothing to do while the tasks aren't indexed yet: they're read when first asked.
   */
  changeTask(before: LinkTask | undefined, after: LinkTask | undefined): void;
  /** The lists (or the saved filters) now: read again when next asked */
  setLists(
    lists: Iterable<{
      id: string;
    }>,
  ): void;
  setFilters(
    filters: Iterable<{
      id: string;
    }>,
  ): void;
  /** The code in a task's link: 8 characters, or the full ID if another one shares them. */
  taskCode: (id: string) => string;
  listCode: (id: string) => string;
  filterCode: (id: string) => string;
  /** The task a code stands for (an 8-character code or a full ID), or null. */
  task(code: string): string | null;
  list(code: string): string | null;
  /** The saved filter a code stands for (an 8-character code or a full ID), or null. */
  filter(code: string): string | null;
  /** The list a task is in, if it's known. */
  listOf: (taskId: string) => string | null;
  /**
   * Reads the links in up to `count` more of a view's tasks (dWSuNya2, "Mentioned in"); whether
   * every task is read. The view keeps the read ones up to date.
   */
  readMentions(count: number): boolean;
  /**
   * The tasks and notes that link to this one on one of `servers` (their addresses), open ones
   * first, each newest change first; without itself and the trash. Of the tasks read so far.
   */
  mentionsOf(taskId: string, servers: readonly string[]): string[];
}
