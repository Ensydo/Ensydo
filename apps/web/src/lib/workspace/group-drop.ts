import { adoptFields, groupFields, type IntoGroup, type ItemValues } from '@ensydo/kernel';
import { EVENING, OVERDUE, PINNED, groupOf, type ViewConfig } from '#lib/arrange.js';
import { dayLabel } from '#lib/dates.js';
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

/** Group `key` of a view grouped by `group`, as the kernel's rules know it */
function intoGroup(key: string, group: ViewConfig['group'], label: string): IntoGroup {
  if (key === EVENING) return { evening: true };
  if (group === 'due') {
    if (key === 'none') return { day: null };
    return key === 'later' ? { later: true } : { day: key };
  }
  if (group === 'priority') return { priority: Number(key.slice(1)) };
  if (group === 'tag') return { tag: key === 'no-tag' ? null : label || key.slice(1) };
  return {};
}

const dayText = (date: string | null, today: string) =>
  date === null ? m.drop_no_date() : m.drop_day({ day: dayLabel(date, today) });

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
  const { changes, day } = groupFields(
    task,
    intoGroup(key, group, label),
    { evening: from === EVENING, overdue: from === OVERDUE },
    today,
  );
  out.changes = changes;
  if (changes.evening) out.labels.push(m.drop_evening());
  else {
    if (changes.evening === false) out.labels.push(m.drop_not_evening());
    if (day !== undefined) out.labels.push(dayText(day, today));
  }
  if (changes.priority !== undefined)
    out.labels.push(m.drop_priority({ priority: priorityOf(changes.priority).label() }));
  if (changes.tags)
    out.labels.push(
      key === 'no-tag'
        ? m.drop_untag({ tag: task.tags[0]! })
        : m.drop_tag({ tag: changes.tags[0]! }),
    );
  if (group === 'list' && key !== EVENING) out.toList = key;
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
  if (!neighbour || key === EVENING || (config.sort !== 'due' && config.sort !== 'priority'))
    return none;
  const now = { ...task, ...changes } as Task;
  const adopt = adoptFields(now, neighbour, config.sort, today);
  if (!adopt) return none;
  const after = { ...now, ...adopt.changes } as Task;
  if (groupOf(after, config.group, today) !== groupOf(now, config.group, today)) return none;
  const label =
    adopt.day !== undefined
      ? dayText(adopt.day, today)
      : m.drop_priority({ priority: priorityOf(neighbour.priority).label() });
  return { changes: adopt.changes, label };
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
