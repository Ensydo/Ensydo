import { dayProgress, localDate, type TimelineEntry, type View } from '@ensydo/kernel';
import { formatTime, hour12 } from './format.svelte.js';
import { m } from './i18n.js';
import { plainTitle } from './links.js';
import { forOccurrence, laterReminder, routineRowLine, taskLine } from './reminder-text.js';
import { cn } from './utils.js';
import type { Workspace } from './workspace/workspace.svelte.js';

/**
 * A reminder's row, shared by the Reminders tab and For you (Updates): what it's of, what it was
 * for, and the classes that line the rows up as an agenda.
 */

export interface ReminderSubject {
  title: string;
  icon: string | null;
  color: string | null;
  habit: boolean;
  inbox?: boolean;
  /** The list's name, for a task */
  list?: string | null;
}

/** What a row shows: its name, its icon (list's or habit's), and that it's a habit */
export function reminderSubject(view: View, e: TimelineEntry): ReminderSubject | null {
  if (e.type === 'habit') {
    const h = view.habits.find((x) => x.id === e.id);
    return h ? { title: h.name, icon: h.icon, color: h.color, habit: true } : null;
  }
  const t = view.tasks.get(e.id);
  if (!t) return null;
  const list = view.lists.find((l) => l.id === t.listId);
  return {
    title: plainTitle(t.title) || m.untitled(),
    icon: list?.icon ?? null,
    color: list?.color ?? null,
    inbox: !!list?.inbox,
    habit: false,
    list: list ? (list.inbox ? m.list_inbox() : list.name) : null,
  };
}

export const sourceLabel = (e: TimelineEntry) =>
  ({
    start: m.reminders_start(),
    deadline: m.reminders_deadline(),
    snooze: m.reminders_snoozed(),
    habit: m.reminders_habit(),
    streak: m.reminders_streak(),
  })[e.source];

/**
 * What a row says it's for, the notification's words (reminder-text.ts, yS5JGtyB): "At 19:30",
 * "Deadline today 19:30", "Routine · 1 of 3 today"; the row adds the list.
 */
export function reminderNote(view: View, e: TimelineEntry): string {
  if (e.type === 'habit') {
    const h = view.habits.find((x) => x.id === e.id);
    const streak = e.source === 'streak';
    // Another day's (a coming one): nothing to say about that day yet.
    if (!h || (e.occ && e.occ !== localDate()))
      return streak ? m.reminders_streak() : m.reminders_habit();
    return routineRowLine({
      count: h.data.checkins[e.occ]?.count ?? 0,
      target: dayProgress(h.data, e.occ || localDate()).need,
      later: laterReminder(h.reminders, e.at),
      streak,
    });
  }
  const t = view.tasks.get(e.id);
  if (!t) return sourceLabel(e);
  return taskLine(forOccurrence({ start: t.start, deadline: t.deadline }, e.occ), e.source, e.at);
}

export const reminderTime = (d: Date) => formatTime(d.getHours(), d.getMinutes());

/**
 * A row reaches past the column's edge by its padding, so its time lines up with the title.
 * Desktop: as tight as a list's rows, with their type scale (ReminderLabel, xI3vwqcP).
 */
export const reminderRowButton =
  'hover:bg-accent active:bg-accent focus-ring -ms-2 flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left md:gap-2.5 md:py-1';
/** The time first, as in an agenda: one width for all, so the names line up */
export const reminderTimeCol = () =>
  cn(
    'text-muted-foreground shrink-0 text-sm tabular-nums md:text-xs',
    hour12() ? 'w-[4.5rem] md:w-16' : 'w-11 md:w-10',
  );

export const reminderHeading = 'section-label';

/** A row opens its task or its habit (beside the page, a sheet on phones) */
export function openReminder(ws: Pick<Workspace, 'sel' | 'habits'>, e: TimelineEntry) {
  if (e.type === 'habit') ws.habits.show(e.id);
  else ws.sel.open(e.id);
}
