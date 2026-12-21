import type { Task } from './view';
/**
 * "This Evening" in Today: a task with the evening flag and a start date of today. The flag
 * only matters while that holds; one that started on an earlier day shows with the day's tasks.
 */
export declare const isEvening: (t: Pick<Task, 'evening' | 'start'>, today: string) => boolean;
/** Today's tasks split into the day's part and "This Evening" (each keeps its order). */
export declare function splitEvening<T extends Pick<Task, 'evening' | 'start'>>(
  tasks: T[],
  today: string,
): {
  day: T[];
  evening: T[];
};
/**
 * Moving a task to another day (or taking its date away) ends "This Evening": the flag to add to
 * the changes, if it needs clearing. Changes that set `evening` themselves are left alone.
 */
export declare function eveningCleared(
  task: Pick<Task, 'evening' | 'start'>,
  changes: {
    start?: {
      date: string;
    } | null;
    evening?: boolean;
  },
):
  | {
      evening: false;
    }
  | Record<string, never>;
