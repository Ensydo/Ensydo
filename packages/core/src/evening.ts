import type { Task } from './view';

/**
 * "This Evening" in Today: a task with the evening flag and a start date of today. The flag
 * only matters while that holds; one that started on an earlier day shows with the day's tasks.
 */
export const isEvening = (t: Pick<Task, 'evening' | 'start'>, today: string): boolean =>
  t.evening && t.start?.date === today;

/** Today's tasks split into the day's part and "This Evening" (each keeps its order). */
export function splitEvening<T extends Pick<Task, 'evening' | 'start'>>(
  tasks: T[],
  today: string,
): { day: T[]; evening: T[] } {
  const day: T[] = [];
  const evening: T[] = [];
  for (const t of tasks) (isEvening(t, today) ? evening : day).push(t);
  return { day, evening };
}

/**
 * Moving a task to another day (or taking its date away) ends "This Evening": the flag to add to
 * the changes, if it needs clearing. Changes that set `evening` themselves are left alone.
 */
export function eveningCleared(
  task: Pick<Task, 'evening' | 'start'>,
  changes: { start?: { date: string } | null; evening?: boolean },
): { evening: false } | Record<string, never> {
  if (!task.evening || changes.evening !== undefined || changes.start === undefined) return {};
  return changes.start?.date === task.start?.date ? {} : { evening: false };
}
