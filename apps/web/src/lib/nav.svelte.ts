import CalendarCheck from '@lucide/svelte/icons/calendar-check';
import CalendarRange from '@lucide/svelte/icons/calendar-range';
import Layers from '@lucide/svelte/icons/layers';
import Sofa from '@lucide/svelte/icons/sofa';
import UserRoundCheck from '@lucide/svelte/icons/user-round-check';
import NotebookText from '@lucide/svelte/icons/notebook-text';
import { PersistedState } from 'runed';
import type { Component } from 'svelte';
import { localDate } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import { assignedTasks, inToday, missedDeadline, type Task, type View } from '#lib/tasks.js';

/**
 * What the Tasks column (Sidebar) and the phone's Tools › All lists (MobileNav) both show, in the
 * same order and with the same numbers: the smart views, the saved filters, the lists as a tree.
 */

/**
 * The only numbers: missed deadlines (red) everywhere they're counted, and the rest of Today
 * (grey) on Today alone, each hidden at 0. Upcoming, Anytime and Someday have none.
 * **Why:** a grey "1" beside the Inbox read as its size while it held 2 tasks; a due-today count
 * per list is a number nobody can guess (AmevSSyf).
 */
export type Due = { late: number; today: number };
export const NO_DUE: Due = { late: 0, today: 0 };
/** Today's numbers: past their deadline, and the rest */
export function dueNow(tasks: readonly Task[]): Due {
  const today = localDate();
  const had = counted.get(tasks);
  if (had?.day === today) return had.due;
  const due = tasks.filter((t) => t.kind === 'task' && inToday(t, today));
  const late = due.filter((t) => missedDeadline(t, today)).length;
  const counts = { late, today: due.length - late };
  counted.set(tasks, { day: today, due: counts });
  return counts;
}
/**
 * The numbers of tasks as counted before, while they're the same array (a list's `open` stays the
 * same until its tasks change) and the same day: after a change only its list is counted again.
 * Counting every task took 6–9 ms of a check off's and an add's first frame at 20,000 tasks
 * (hcelZL42).
 */
const counted = new WeakMap<readonly Task[], { day: string; due: Due }>();
/** Today's numbers over every list, each list counted only when its tasks changed */
export function todayDue(view: View): Due {
  const sum = { late: 0, today: 0 };
  for (const l of view.lists) {
    const due = dueNow(l.open);
    sum.late += due.late;
    sum.today += due.today;
  }
  return sum;
}
/** The Inbox's, a list's and Assigned to me's number: missed deadlines only */
export const lateNow = (tasks: readonly Task[]): Due => ({ late: dueNow(tasks).late, today: 0 });

/**
 * Smart views kept out of the navigation (sidebar, phone Places and Go to, command palette) for
 * now; their routes, code and data stay, so emptying this brings them back.
 * **Why:** it's not settled yet what to do with Anytime and Someday (K1QQfQmn).
 */
export const HIDDEN_VIEWS: readonly string[] = ['anytime', 'someday'];
export const viewShown = (id: string) => !HIDDEN_VIEWS.includes(id);

/**
 * The Notes view (1Gbh2nbZ): on this device unless switched off in Settings › General ›
 * Sidebar. The first smart view that can be switched off.
 */
export const notesViewPref = new PersistedState<boolean>('ensydo:notes-view', true);
export const notesViewOn = () => notesViewPref.current;

export type SmartView = {
  id: string;
  label: string;
  icon: Component;
  count: Due;
};

/**
 * The smart views after the Inbox; Habits is a tool of its own. Assigned to me only once a task
 * is (that needs a shared list); it stays while it's the view shown, so unassigning the last task
 * doesn't pull it away under you. A hidden view (HIDDEN_VIEWS) likewise shows only while it's the
 * view shown (opened by its address).
 */
export function smartViews(
  view: View,
  me: string | null,
  current: string,
  /** Whether a user is in a list: assignees who aren't don't count */
  member?: (listId: string, userId: string) => boolean,
): SmartView[] {
  const assigned = me ? assignedTasks(view, me, member) : [];
  const views: SmartView[] = [
    {
      id: 'today',
      label: m.view_today(),
      icon: CalendarCheck,
      count: todayDue(view),
    },
    { id: 'upcoming', label: m.view_upcoming(), icon: CalendarRange, count: NO_DUE },
    ...(notesViewOn() || current === 'notes'
      ? [{ id: 'notes', label: m.view_notes(), icon: NotebookText, count: NO_DUE }]
      : []),
    { id: 'anytime', label: m.view_anytime(), icon: Layers, count: NO_DUE },
    { id: 'someday', label: m.view_someday(), icon: Sofa, count: NO_DUE },
    ...(assigned.length || current === 'assigned'
      ? [
          {
            id: 'assigned',
            label: m.view_assigned(),
            icon: UserRoundCheck,
            count: lateNow(assigned),
          },
        ]
      : []),
  ];
  return views.filter((v) => viewShown(v.id) || v.id === current);
}

/** Folded areas and the saved filters (FILTERS), on this device; one for both places. */
export const FILTERS = 'filters';
const folded = new PersistedState<string[]>('ensydo:sidebar-folded', []);
export const isFolded = (id: string) => folded.current.includes(id);
export const toggleFold = (id: string) =>
  (folded.current = isFolded(id)
    ? folded.current.filter((x) => x !== id)
    : [...folded.current, id]);

/**
 * The places opened last (lists, smart views like Today, saved filters as `filter:<id>`), newest
 * first, on this device: the phone's Go to menu offers them.
 */
export const RECENT_LISTS = 3;
// One more than shown: the list shown is left out.
const recentLists = new PersistedState<string[]>('ensydo:recent-lists', []);
export const recentListIds = () => recentLists.current;
export function rememberList(id: string) {
  if (recentLists.current[0] === id) return;
  recentLists.current = [id, ...recentLists.current.filter((x) => x !== id)].slice(
    0,
    RECENT_LISTS + 1,
  );
}

/**
 * The tasks opened or added last, newest first, on this device: the phone's Go to menu offers them
 * (a task just added too, KESLTCry: it was only those opened).
 */
export const RECENT_TASKS = 3;
// A few more than shown: the task open and tasks gone since are left out.
const recentTasks = new PersistedState<string[]>('ensydo:recent-tasks', []);
/** The task opened last (Go to marks it "Last open"), apart: one added since comes before it */
const lastOpenTask = new PersistedState<string | null>('ensydo:last-open-task', null);
export const recentTaskIds = () => recentTasks.current;
// (A device from before it had its own mark: the first of the list was the one opened last.)
export const lastOpenTaskId = () => lastOpenTask.current ?? recentTasks.current[0] ?? null;
export function rememberTask(id: string, how: 'opened' | 'added' = 'opened') {
  // (Kept before there was a mark of its own: the first of the list was the one opened last.)
  if (how === 'opened') lastOpenTask.current = id;
  else lastOpenTask.current ??= recentTasks.current[0] ?? null;
  if (recentTasks.current[0] === id) return;
  recentTasks.current = [id, ...recentTasks.current.filter((x) => x !== id)].slice(
    0,
    RECENT_TASKS + 5,
  );
}
