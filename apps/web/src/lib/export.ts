import type { Due, Repeat, StorageAdapter } from '@ensydo/kernel';
import { download, type Attachment } from './attachments';
import { listFromStorage, type Habit, type List, type Task, type View } from './tasks';

/** Version of the JSON export's format; raised when a field changes meaning or goes away. */
export const EXPORT_VERSION = 1;

export interface ExportedAttachment {
  name: string;
  type: string;
  size: number;
  addedAt: string;
}

export interface ExportedTask {
  id: string;
  kind: 'task' | 'note';
  title: string;
  /** Markdown */
  notes: string;
  /** The parent task's ID for a subtask */
  parent: string | null;
  /** A section's ID in the same list */
  section: string | null;
  completed: boolean;
  /** Closed as "Won't do" (then `completed` too: closed) */
  wontDo: boolean;
  completedAt: string | null;
  trashed: boolean;
  trashedAt: string | null;
  /** When it starts */
  start: Due | null;
  deadline: Due | null;
  /** Minutes relative to the start date (negative: before) */
  reminders: number[];
  deadlineReminders: number[];
  repeat: Repeat | null;
  someday: boolean;
  /** Minutes, or null */
  duration: number | null;
  /** 0 none, 1 low, 2 medium, 3 high */
  priority: number;
  tags: string[];
  pinnedAt: string | null;
  /** A user ID */
  assignee: string | null;
  checklist: { id: string; text: string; done: string | null }[];
  comments: {
    id: string;
    author: string;
    body: string;
    createdAt: string;
    editedAt: string | null;
    attachments: ExportedAttachment[];
  }[];
  attachments: ExportedAttachment[];
}

export interface ExportedList {
  id: string;
  name: string;
  /** 'area' for an area: it holds lists (their `parent`), no tasks */
  kind: 'list' | 'area';
  inbox: boolean;
  color: string | null;
  icon: string | null;
  /** A shopping list; left out of others */
  shopping?: true;
  /** Markdown */
  notes: string;
  layout: 'list' | 'board';
  /** The area it's in (as this user sees it), or null */
  parent: string | null;
  archivedAt: string | null;
  trashedAt: string | null;
  /** `group`: which group of the shop it is, in a shopping list */
  sections: { id: string; name: string; group?: string }[];
  /** Every task of the list: open, completed and in the trash, in the list's order */
  tasks: ExportedTask[];
}

export interface ExportedHabit {
  id: string;
  name: string;
  /** One line of Markdown, when it has one */
  description?: string;
  icon: string | null;
  color: string | null;
  goal: Habit['goal'];
  /** "HH:MM" */
  reminders: string[];
  startDate: string;
  archivedAt: string | null;
  /** Its category's name, or null */
  category?: string | null;
  /** Count and skipped by local date */
  checkins: Record<string, { count: number; skipped: boolean }>;
}

export interface EnsydoExport {
  format: 'ensydo-export';
  version: number;
  exportedAt: string;
  scope: 'all' | 'list';
  lists: ExportedList[];
  /** Everything only (habits aren't part of a list) */
  habits?: ExportedHabit[];
}

/** What the kernel's view gives a shopping list without an icon of its own */
const SHOPPING_ICON = 'lucide:shopping-cart';

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byOrder = (a: { order: string; id: string }, b: { order: string; id: string }) =>
  cmp(a.order, b.order) || cmp(a.id, b.id);

const attachment = (a: Attachment): ExportedAttachment => ({
  name: a.name,
  type: a.type,
  size: a.size,
  addedAt: a.addedAt,
});

export function exportTask(t: Task): ExportedTask {
  return {
    id: t.id,
    kind: t.kind,
    title: t.title,
    notes: t.body,
    parent: t.parent,
    section: t.section,
    completed: !!t.completedAt,
    wontDo: t.cancelled,
    completedAt: t.completedAt,
    trashed: !!t.deletedAt,
    trashedAt: t.deletedAt,
    start: t.start,
    deadline: t.deadline,
    reminders: t.reminders,
    deadlineReminders: t.deadlineReminders,
    repeat: t.repeat,
    someday: t.someday,
    duration: t.duration,
    priority: t.priority,
    tags: t.tags,
    pinnedAt: t.pinnedAt,
    assignee: t.assignee,
    checklist: t.checklist.map((c) => ({ id: c.id, text: c.text, done: c.done })),
    comments: t.comments.map((c) => ({
      id: c.id,
      author: c.author,
      body: c.body,
      createdAt: c.createdAt,
      editedAt: c.editedAt,
      attachments: c.attachments.map(attachment),
    })),
    attachments: t.attachments.map(attachment),
  };
}

/** A list's tasks, all states, in its order. */
export const listTasks = (list: List): Task[] =>
  [...list.open, ...list.done, ...list.trashed].sort(byOrder);

export function exportList(list: List): ExportedList {
  return {
    id: list.id,
    name: list.name,
    kind: list.kind,
    inbox: list.inbox,
    color: list.color,
    // (The cart is only shown for a shopping list without an icon of its own.)
    icon: list.shopping && list.icon === SHOPPING_ICON ? null : list.icon,
    ...(list.shopping ? { shopping: true as const } : {}),
    notes: list.description,
    layout: list.layout,
    parent: list.parent,
    archivedAt: list.archivedAt,
    trashedAt: list.deletedAt,
    sections: list.sections.map((s) => ({
      id: s.id,
      name: s.name,
      ...(list.shopping && s.group ? { group: s.group } : {}),
    })),
    tasks: listTasks(list).map(exportTask),
  };
}

const exportHabit = (h: Habit, categories: View['habitCategories']): ExportedHabit => ({
  id: h.id,
  name: h.name,
  ...(h.description ? { description: h.description } : {}),
  icon: h.icon,
  color: h.color,
  goal: h.goal,
  reminders: h.reminders,
  startDate: h.data.startDate,
  archivedAt: h.archivedAt,
  category: categories.find((c) => c.id === h.category)?.name ?? null,
  checkins: h.data.checkins,
});

/**
 * A list with every task, read from its own records: the workspace's view leaves out the ones
 * completed long ago (cold, storage.ts) until they're asked for. Where it sits among the lists
 * needs the other lists' records, so that's the view's.
 */
export async function wholeList(storage: StorageAdapter, list: List): Promise<List> {
  const whole = await listFromStorage(storage, list.id);
  return whole ? { ...whole, parent: list.parent } : list;
}

/** One list as an export object. */
export function exportOneList(list: List, now = new Date()): EnsydoExport {
  return {
    format: 'ensydo-export',
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    scope: 'list',
    lists: [exportList(list)],
  };
}

/**
 * Everything: all lists (also archived and in the trash) with their tasks, and the habits. Not the
 * lists made for a routine (List.forRoutine): they hold nothing but the routine, which comes
 * with the habits (an export's habits don't name their list), and imported they'd be ordinary
 * lists in the sidebar.
 */
export function exportAll(view: View, now = new Date()): EnsydoExport {
  const lists = [...view.lists, ...view.archivedLists, ...view.trashedLists].filter(
    (l) => !l.forRoutine,
  );
  return {
    format: 'ensydo-export',
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    scope: 'all',
    lists: lists.map(exportList),
    habits: [...view.habits, ...view.archivedHabits].map((h) =>
      exportHabit(h, view.habitCategories),
    ),
  };
}

export const toJson = (data: EnsydoExport): string => JSON.stringify(data, null, 2) + '\n';

/** A CSV field: quoted when it holds a comma, quote or line break; quotes doubled. */
export function csvField(value: string | number | boolean | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_COLUMNS = [
  'ID',
  'Parent ID',
  'List',
  'Section',
  'Type',
  'Title',
  'Notes',
  'Status',
  'Completed at',
  'Start date',
  'Start time',
  'Deadline date',
  'Deadline time',
  'Repeat',
  'Reminders',
  'Priority',
  'Tags',
  'Checklist',
  'Comments',
  'Attachments',
] as const;

const PRIORITIES = ['none', 'low', 'medium', 'high'];

/** A repeat rule in words that read back easily: "every 2 weeks on 1,3" (0 = Sunday). */
export function repeatText(r: Repeat | null): string {
  if (!r) return '';
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
  let s = `every ${r.interval > 1 ? `${r.interval} ${unit}s` : unit}`;
  if (r.days?.length) s += ` on ${r.days.join(',')}`;
  if (r.freq === 'monthly' && r.last) s += ' on the last day';
  if (r.from === 'done') s += ' after completion';
  return s;
}

/** One list as CSV: a row per task (subtasks too), CRLF line ends, a header row. */
export function toCsv(list: List): string {
  const sections = new Map(list.sections.map((s) => [s.id, s.name]));
  const rows = listTasks(list).map((t) => {
    const status = t.deletedAt
      ? 'trashed'
      : t.cancelled
        ? 'wontdo'
        : t.completedAt
          ? 'completed'
          : 'open';
    return [
      t.id,
      t.parent ?? '',
      list.name,
      (t.section && sections.get(t.section)) || '',
      t.kind,
      t.title,
      t.body,
      status,
      t.completedAt ?? '',
      t.start?.date ?? '',
      t.start?.time ?? '',
      t.deadline?.date ?? '',
      t.deadline?.time ?? '',
      repeatText(t.repeat),
      t.reminders.join(' '),
      PRIORITIES[t.priority] ?? 'none',
      t.tags.join(', '),
      t.checklist.map((c) => `${c.done ? '[x]' : '[ ]'} ${c.text}`).join('\n'),
      String(t.comments.length),
      t.attachments.map((a) => a.name).join(', '),
    ]
      .map(csvField)
      .join(',');
  });
  return [CSV_COLUMNS.join(','), ...rows].join('\r\n') + '\r\n';
}

/** A file name from a title: no characters file systems dislike. */
export function fileSafe(name: string): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, 80) || 'list';
}

/** Saves an export like an attachment (a download); CSV gets a byte order mark so Excel reads UTF-8. */
export async function saveExport(kind: 'json' | 'csv', text: string, name: string) {
  const blob =
    kind === 'json'
      ? new Blob([text], { type: 'application/json' })
      : new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' });
  await download(blob, `${name}.${kind}`);
}

/** The file name (without extension): a name, and today's date. */
export const exportName = (name: string, now = new Date()) =>
  `${fileSafe(name)}-${now.toISOString().slice(0, 10)}`;
