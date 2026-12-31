import type {
  HabitAmount,
  HabitGoal,
  HabitMode,
  HabitOften,
  HabitWho,
  RoutineKind,
} from '@ensydo/kernel';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import CalendarRange from '@lucide/svelte/icons/calendar-range';
import Grip from '@lucide/svelte/icons/grip';
import LayoutList from '@lucide/svelte/icons/layout-list';
import Table from '@lucide/svelte/icons/table';
import type { Component } from 'svelte';
import { weekDays } from './format.svelte';
import { intlLocale, m } from './i18n';
import type { Habit } from './tasks';

/** "Mon", "Tue", …; 0 = Sunday */
export const weekdayName = (day: number, style: 'short' | 'narrow' = 'short') =>
  new Date(2026, 9, 11 + day).toLocaleDateString(intlLocale(), { weekday: style }); // 11 Oct 2026 = Sunday

/** "Every day", "8 times a day", "3 times a week", "Mon, Wed, Fri" */
export function goalLabel(goal: HabitGoal): string {
  if (goal.per === 'week') return m.goal_label_weekly({ count: goal.count });
  const days = goal.days && goal.days.length < 7 ? goal.days : null;
  const every = goal.count === 1 ? m.goal_label_daily() : m.goal_label_count({ count: goal.count });
  if (!days) return every;
  const named = weekDays()
    .filter((d) => days.includes(d))
    .map((d) => weekdayName(d))
    .join(', ');
  return goal.count === 1 ? m.goal_label_days({ days: named }) : `${every} · ${named}`;
}

/** The icon to show: its own, or a target */
export const habitIcon = (h: Pick<Habit, 'icon' | 'color'>) => ({
  icon: h.icon ?? 'lucide:target',
  color: h.color,
  inbox: false,
});

/** A day's check-in as a tap or the Add sheet writes it: how much, skipped, and for chores whom
 * it's credited to (`for`, null: the user); `own`, `tapped`: an Undo's, the user's part of it
 * before the tap and after it */
export type CheckinChange = {
  count: number;
  skipped: boolean;
  for?: string | null;
  own?: number;
  tapped?: number;
};

/**
 * How the Habits page shows the habits: a card each with its history (a year grid, the last 7
 * days, a month calendar), a table (a row per habit, the last days as columns) or a line each
 * (no history). Phones offer all five (Week first), desktop all but Compact.
 */
export type HabitsView = 'year' | 'week' | 'month' | 'table' | 'compact';
export const HABITS_VIEWS: Record<'phone' | 'desktop', HabitsView[]> = {
  phone: ['week', 'month', 'year', 'table', 'compact'],
  desktop: ['year', 'week', 'month', 'table'],
};
export const habitsViewLabel = (v: HabitsView) =>
  ({
    year: m.habits_view_year,
    week: m.habits_view_week,
    month: m.habits_view_month,
    table: m.habits_view_table,
    compact: m.habits_view_compact,
  })[v]();
/** The desktop's view switcher (PageHeader) with each view's icon beside its label, as the tool
 * switcher has; false: the labels alone. */
export const HABITS_SWITCH_ICONS = true;
export const HABITS_VIEW_ICONS: Record<HabitsView, Component<{ class?: string }>> = {
  year: Grip,
  week: CalendarRange,
  month: CalendarDays,
  table: Table,
  compact: LayoutList,
};

/** What the habit editor saves */
export type HabitChanges = {
  name: string;
  /** One line of Markdown (routine-description.ts) */
  description: string;
  icon: string | null;
  color: string | null;
  /** The routine (GJmdMsRM): the goal older clients show is written from it (core: goalFor) */
  kind: RoutineKind;
  often: HabitOften;
  /** null: once */
  amount: HabitAmount | null;
  /** A chore's in a shared list; null: anyone, or not a chore */
  who?: HabitWho | null;
  reminders: string[];
  category: string | null;
  /** A new habit's list (null: the user's own) and whose check-ins count there */
  listId?: string | null;
  mode?: HabitMode;
};
