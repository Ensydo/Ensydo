import type { List, View } from '@ensydo/kernel';
import { addDays, localDate } from './dates.js';
import { overdueSince, type Task } from './tasks.js';

/**
 * Archive's Your week (bgP4IqRS): what the user got done in the last seven days, day by day, and
 * what has waited too long. The apps' is the shared core's (`crates/ensydo-core/src/screens/
 * week.rs`); `rust-week-fixtures.test.ts` holds both to the same vectors.
 */

/** How many days it looks back on, today with them */
const DAYS = 7;
/** How many days past its date a task has waited too long */
const WAITS = 7;
/** How many of those show until the user asks for them all */
export const FEW = 5;
/** The most that show then */
const MOST = 200;

export type WaitUnit = 'days' | 'weeks' | 'months';
export interface Waiting {
  task: Task;
  count: number;
  unit: WaitUnit;
}
export interface Week {
  /** Oldest first, today last */
  days: { date: string; done: number }[];
  done: number;
  /** The longest first */
  waiting: Waiting[];
  /** With those not in `waiting` */
  waitingCount: number;
}

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** The user did it: done, not given up, by them or by nobody known. */
const mineDone = (t: Task, me: string | null) =>
  !!t.completedAt && !t.cancelled && (!t.completedBy || !me || t.completedBy === me);

/** How many days an open task of the user's has waited too long; null when it hasn't. */
function waited(t: Task, today: string, me: string | null, assignee: string | null) {
  if (t.completedAt || t.deletedAt || t.someday || t.kind !== 'task') return null;
  if (assignee && assignee !== me) return null;
  const since = overdueSince(t);
  if (!since) return null;
  const days = dayNumber(today) - dayNumber(since.date);
  return days >= WAITS ? days : null;
}

/** `days` in the words a person would use. */
const length = (days: number): { count: number; unit: WaitUnit } =>
  days < 14
    ? { count: days, unit: 'days' }
    : days < 60
      ? { count: Math.floor(days / 7), unit: 'weeks' }
      : { count: Math.floor(days / 30), unit: 'months' };

export function weekBack(
  view: Pick<View, 'lists'>,
  {
    today,
    me,
    all = false,
    watched,
    assigneeOf,
  }: {
    today: string;
    me: string | null;
    /** Every waiting task, not the first few */
    all?: boolean;
    /** A list the user may only look at: what waits there isn't theirs to move */
    watched: (list: List) => boolean;
    /** Whom a task is assigned to, someone still in its list */
    assigneeOf: (t: Task) => string | null;
  },
): Week {
  const days = Array.from({ length: DAYS }, (_, i) => ({
    date: addDays(today, i - DAYS + 1),
    done: 0,
  }));
  const waiting: { task: Task; days: number }[] = [];
  for (const list of view.lists) {
    for (const t of list.done) {
      if (!mineDone(t, me)) continue;
      const date = localDate(new Date(t.completedAt!));
      const day = days.find((d) => d.date === date);
      if (day) day.done++;
    }
    if (watched(list)) continue;
    for (const t of list.open) {
      const n = waited(t, today, me, assigneeOf(t));
      if (n !== null) waiting.push({ task: t, days: n });
    }
  }
  waiting.sort(
    (a, b) =>
      b.days - a.days ||
      b.task.priority - a.task.priority ||
      (a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0),
  );
  return {
    days,
    done: days.reduce((n, d) => n + d.done, 0),
    waiting: waiting
      .slice(0, all ? MOST : FEW)
      .map(({ task, days: n }) => ({ task, ...length(n) })),
    waitingCount: waiting.length,
  };
}
