import type { List, Task, View } from './view';
/** Which of a list's tasks a view looks at */
export type PickFrom = 'open' | 'done' | 'all';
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
export declare class Picks {
  #private;
  pick(
    view: View,
    key: string,
    keep: (t: Task, list: List) => boolean,
    {
      from,
      order,
      listKey,
    }?: {
      from?: PickFrom;
      order?: (a: Task, b: Task) => number;
      /** What `keep` depends on per list besides `key` (e.g. whether someone is a member) */
      listKey?: (list: List) => string;
    },
  ): Task[];
}
