import type { ItemValues } from '@ensydo/kernel';
import { EVENING, OVERDUE, PINNED, groupOf, type ViewConfig } from '#lib/arrange.js';
import { addDays, dayInText, dayLabel } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import { priority as priorityOf } from '#lib/priority.js';
import { tagKey, whenOf, type Task } from '#lib/tasks.js';

/**
 * What dropping a task into a group of a grouped or sorted view changes (rUfbJOtm): the group
 * decides the field (a day, a priority, a tag, a list, This Evening), the sorting where it lands.
 * Into another group only the group's field changes (P5T0rBpB); moved within its group, sorted
 * by date or priority, it takes the value of the task above it (below, at the top), as long as
 * that keeps it in its group. In manual order it's put between its neighbours of the same list.
 */
export interface GroupDrop {
  /** Field changes (none: only a new place, or nothing) */
  changes: Partial<ItemValues>;
  /** Moves it to that list (a list group in a view across lists) */
  toList: string | null;
  /** What changed, for the Undo toast */
  labels: string[];
}

/** Groups nothing can be dropped into (other than the one it came from) */
export const REFUSES_DROPS = new Set([OVERDUE, PINNED]);

/** The changes that put a task on `date` (null: no date), keeping its time. */
export function dayChanges(task: Task, date: string | null): Partial<ItemValues> {
  if (date === null)
    return task.start || task.deadline ? { start: null, deadline: null, snoozedUntil: null } : {};
  // Only a deadline: that's its date.
  if (!task.start && task.deadline)
    return task.deadline.date === date ? {} : { deadline: { ...task.deadline, date } };
  const out: Partial<ItemValues> = {};
  if (task.start?.date !== date) {
    out.start = { ...(task.start ?? { time: null }), date };
    out.snoozedUntil = null;
  }
  // A deadline before the new day would keep it in the deadline's group: it moves along.
  if (task.deadline && task.deadline.date < date) out.deadline = { ...task.deadline, date };
  return out;
}

/** The field changes of a drop into group `key` (from group `from`) under `group`, with labels. */
export function groupChanges(
  task: Task,
  from: string,
  key: string,
  group: ViewConfig['group'],
  today: string,
  /** The group's heading (a tag group's: the tag as spelled there) */
  label = '',
): GroupDrop {
  const out: GroupDrop = { changes: {}, toList: null, labels: [] };
  if (key === from) return out;
  const note = task.kind === 'note';
  if (key === EVENING) {
    if (note) return out;
    out.changes = { evening: true, ...(task.start?.date === today ? {} : dayChanges(task, today)) };
    out.labels.push(m.drop_evening());
    return out;
  }
  if (from === EVENING) {
    out.changes.evening = false;
    out.labels.push(m.drop_not_evening());
  }
  // Out of Overdue (other than onto a day): it's today's now, or it would go straight back.
  if (from === OVERDUE && group !== 'due' && !note) {
    Object.assign(out.changes, dayChanges(task, today));
    out.labels.push(m.drop_day({ day: dayInText(today, today) }));
  }
  if (group === 'due' && !note) {
    const date =
      key === 'none'
        ? null
        : key === 'later'
          ? (whenOf(task, today)?.date ?? '') > addDays(today, 6)
            ? undefined
            : addDays(today, 7)
          : key;
    if (date !== undefined) {
      Object.assign(out.changes, dayChanges(task, date));
      out.labels.push(
        date === null ? m.drop_no_date() : m.drop_day({ day: dayInText(date, today) }),
      );
    }
  } else if (group === 'priority') {
    const p = Number(key.slice(1));
    out.changes.priority = p;
    out.labels.push(m.drop_priority({ priority: priorityOf(p).label() }));
  } else if (group === 'tag') {
    // The tag it's grouped by (its first) is swapped for this one, or taken off.
    const first = task.tags[0];
    if (key === 'no-tag') {
      if (first) {
        out.changes.tags = task.tags.slice(1);
        out.labels.push(m.drop_untag({ tag: first }));
      }
    } else {
      const want = key.slice(1);
      const tag = task.tags.find((t) => tagKey(t) === want) ?? (label || want);
      out.changes.tags = [tag, ...task.tags.slice(1).filter((t) => tagKey(t) !== want)];
      out.labels.push(m.drop_tag({ tag }));
    }
  } else if (group === 'list') {
    out.toList = key;
  }
  return out;
}

/**
 * A: the value of the neighbour (above, else below) the sorting is by, when taking it keeps the
 * task in its group. Never a date in the past: beside an overdue task it's today.
 */
export function adoptChanges(
  task: Task,
  changes: Partial<ItemValues>,
  neighbour: Task | undefined,
  config: ViewConfig,
  today: string,
  key: string,
): { changes: Partial<ItemValues>; label: string | null } {
  const none = { changes: {}, label: null };
  if (!neighbour || task.kind === 'note' || key === EVENING) return none;
  const now = { ...task, ...changes } as Task;
  let adopt: Partial<ItemValues>;
  let label: string;
  if (config.sort === 'due') {
    const nd = whenOf(neighbour, today)?.date ?? null;
    const date = nd && nd < today ? today : nd;
    if (date === (whenOf(now, today)?.date ?? null)) return none;
    adopt = dayChanges(now, date);
    label = date === null ? m.drop_no_date() : m.drop_day({ day: dayInText(date, today) });
  } else if (config.sort === 'priority') {
    if (neighbour.priority === now.priority) return none;
    adopt = { priority: neighbour.priority };
    label = m.drop_priority({ priority: priorityOf(neighbour.priority).label() });
  } else return none;
  const after = { ...now, ...adopt } as Task;
  if (groupOf(after, config.group, today) !== groupOf(now, config.group, today)) return none;
  return { changes: adopt, label };
}

/**
 * One thing a drop changes, shown under the dragged task before it's let go (rUfbJOtm): a day,
 * a priority, a tag added or taken off, This Evening, a list, a section, a parent, pinned or not.
 */
export interface DropChip {
  kind: 'day' | 'priority' | 'tag' | 'evening' | 'list' | 'section' | 'parent' | 'pin';
  text: string;
  /** Taken off (a tag, This Evening): struck through */
  off?: boolean;
  /** Its priority (kind priority), for the flag's colour */
  priority?: number;
  /** Its list (kind list), for the icon's colour */
  listId?: string;
}

/** What `changes` (and moving to `toList`) do to `task`, as chips. Order alone shows nothing. */
export function changeChips(
  task: Task,
  changes: Partial<ItemValues>,
  today: string,
  names: { list?: (id: string) => string; section?: (id: string | null) => string } = {},
  toList: string | null = null,
): DropChip[] {
  const out: DropChip[] = [];
  const after = { ...task, ...changes } as Task;
  const dates = (t: Task) => `${t.start?.date ?? ''}/${t.deadline?.date ?? ''}`;
  if (dates(after) !== dates(task)) {
    const now = whenOf(after, today)?.date ?? null;
    out.push({ kind: 'day', text: now === null ? m.drag_no_date() : dayLabel(now, today) });
  }
  if ('evening' in changes && !!changes.evening !== !!task.evening)
    out.push({ kind: 'evening', text: m.this_evening(), off: !changes.evening });
  if ('priority' in changes && changes.priority !== task.priority)
    out.push({
      kind: 'priority',
      text: priorityOf(after.priority).label(),
      priority: after.priority,
    });
  if (changes.tags) {
    const had = new Set(task.tags.map(tagKey));
    const has = new Set(changes.tags.map(tagKey));
    for (const t of changes.tags) if (!had.has(tagKey(t))) out.push({ kind: 'tag', text: t });
    for (const t of task.tags)
      if (!has.has(tagKey(t))) out.push({ kind: 'tag', text: t, off: true });
  }
  if ('section' in changes && changes.section !== task.section && names.section)
    out.push({ kind: 'section', text: names.section(changes.section ?? null) });
  if ('pinnedAt' in changes && !!changes.pinnedAt !== !!task.pinnedAt)
    out.push({ kind: 'pin', text: m.group_pinned(), off: !changes.pinnedAt });
  if (toList && toList !== task.listId)
    out.push({ kind: 'list', text: names.list?.(toList) ?? '', listId: toList });
  return out;
}
