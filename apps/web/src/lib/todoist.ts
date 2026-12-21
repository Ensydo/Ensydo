import { MAX_REMINDERS, MAX_TAG_LENGTH, MAX_TAGS, type Due } from '@ensydo/kernel';
import type { ImportList, ImportTask } from './import';
import { parseQuickAdd } from './quickadd';
import { localParts } from './ticktick';

/**
 * Reading a Todoist account (Settings → Import): the browser asks Todoist's API with the personal
 * API token the user pasted, and nothing else sees it (not our server, not storage). `readTodoist`
 * fetches, `parseTodoist` (pure, so it can be tested) maps the answer onto lists and tasks, and
 * `todoist-import.ts` creates them.
 */

const API = 'https://api.todoist.com/api/v1';

/** The parts of Todoist's objects we read (api/v1; https://developer.todoist.com/api/v1/) */
export interface TodoistDue {
  /** "2026-11-05", floating "2026-11-05T15:00:00" or fixed "2026-11-05T14:00:00Z" */
  date: string;
  timezone?: string | null;
  string?: string;
  lang?: string;
  is_recurring?: boolean;
}

export interface TodoistProject {
  id: string;
  name: string;
  description?: string;
  parent_id: string | null;
  child_order: number;
  is_deleted?: boolean;
  is_archived?: boolean;
  inbox_project?: boolean;
  view_style?: string;
}

export interface TodoistSection {
  id: string;
  name: string;
  project_id: string;
  section_order: number;
  is_deleted?: boolean;
  is_archived?: boolean;
}

export interface TodoistItem {
  id: string;
  project_id: string;
  section_id: string | null;
  parent_id: string | null;
  content: string;
  description?: string;
  /** 1 (none) … 4 (Todoist's p1, urgent) */
  priority: number;
  due: TodoistDue | null;
  deadline?: { date: string } | null;
  labels?: string[];
  child_order: number;
  checked?: boolean;
  is_deleted?: boolean;
  completed_at?: string | null;
}

export interface TodoistNote {
  id: string;
  item_id: string;
  content: string;
  posted_at: string;
  is_deleted?: boolean;
  file_attachment?: { file_name?: string; file_url?: string } | null;
}

export interface TodoistReminder {
  id: string;
  item_id: string;
  type: 'relative' | 'absolute' | 'location';
  due?: TodoistDue | null;
  minute_offset?: number | null;
  is_deleted?: boolean;
}

/** What the sync call answers (plus the completed tasks, fetched apart) */
export interface TodoistData {
  user?: { tz_info?: { timezone?: string } } | null;
  projects?: TodoistProject[];
  sections?: TodoistSection[];
  items?: TodoistItem[];
  notes?: TodoistNote[];
  reminders?: TodoistReminder[];
  /** From /tasks/completed/by_completion_date: the sync call has only open tasks */
  completed?: TodoistItem[];
}

export interface TodoistComment {
  taskKey: string;
  body: string;
  postedAt: string;
}

/** A Todoist project: a list here, inside its parent project's list */
export interface TodoistList extends ImportList {
  key: string;
  parentKey: string | null;
  /** Todoist's Inbox: its tasks go into the Inbox here */
  inbox: boolean;
  description: string;
  board: boolean;
  comments: TodoistComment[];
}

/** Todoist didn't take the token (401/403) */
export class TodoistAuthError extends Error {}

/** How far back completed tasks are read */
export const COMPLETED_MONTHS = 12;

/**
 * Reads the account with `token`: one sync call for everything open, then the tasks completed in
 * the last COMPLETED_MONTHS months (Todoist hands those out 3 months at a time; a plan without the
 * completed archive gets none). The token is used for these calls only and kept nowhere.
 */
export async function readTodoist(
  token: string,
  now = new Date(),
  get: typeof fetch = fetch,
): Promise<TodoistData> {
  const headers = { Authorization: `Bearer ${token.trim()}` };
  const res = await get(`${API}/sync`, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ sync_token: '*', resource_types: '["all"]' }),
  });
  if (res.status === 401 || res.status === 403) throw new TodoistAuthError('token refused');
  if (!res.ok) throw new Error(`Todoist answered ${res.status}`);
  const data = (await res.json()) as TodoistData;
  const completed: TodoistItem[] = [];
  let until = now;
  windows: for (let i = 0; i < COMPLETED_MONTHS / 3; i++) {
    const since = new Date(until);
    since.setUTCMonth(since.getUTCMonth() - 3);
    let cursor: string | null = null;
    // A page cap, so a broken cursor can't loop forever.
    for (let page = 0; page < 100; page++) {
      const q = new URLSearchParams({
        since: since.toISOString(),
        until: until.toISOString(),
        limit: '200',
      });
      if (cursor) q.set('cursor', cursor);
      const r = await get(`${API}/tasks/completed/by_completion_date?${q}`, { headers });
      // No completed archive on this plan (or the endpoint moved): open tasks are what counts.
      if (!r.ok) break windows;
      const body = (await r.json()) as { items?: TodoistItem[]; next_cursor?: string | null };
      completed.push(...(body.items ?? []));
      cursor = body.next_cursor ?? null;
      if (!cursor) break;
    }
    until = since;
  }
  return { ...data, completed };
}

/** Todoist's priority 4 is its p1 (urgent): our high. */
const PRIORITY: Record<number, number> = { 4: 3, 3: 2, 2: 1 };

/** A Todoist date as a floating local date (and time), in the user's time zone if it's fixed. */
export function dueOf(due: { date: string } | null | undefined, timeZone?: string): Due | null {
  const s = due?.date?.trim();
  if (!s) return null;
  const day = /^(\d{4}-\d{2}-\d{2})$/.exec(s);
  if (day) return { date: day[1]!, time: null };
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(s)) {
    const at = new Date(s);
    return Number.isNaN(at.getTime()) ? null : localParts(at, timeZone);
  }
  const floating = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(s);
  return floating ? { date: floating[1]!, time: floating[2]! } : null;
}

/** An ISO timestamp from Todoist's ("2026-11-01T14:54:55.000000Z"), or `fallback` */
function isoOf(s: string | null | undefined, fallback: string): string {
  const at = s ? new Date(s) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : fallback;
}

/** Minutes since the epoch of a local date and time, as if it were UTC (for differences). */
const minutesOf = (d: Due) => Date.parse(`${d.date}T${d.time ?? '00:00'}:00Z`) / 60_000;

/**
 * A repeat from Todoist's due string ("every monday", "every! 3 days", "jeden Tag"), read like
 * quick add reads one. "every!" and "after" count from the completion. Null for what quick add
 * doesn't know ("every 2nd tuesday").
 */
export function repeatOf(due: TodoistDue | null | undefined, now = new Date()) {
  if (!due?.is_recurring || !due.string) return null;
  let s = due.string.trim();
  const fromDone = /\b(?:every|jeden|jede|jedes|alle)!|\bafter\b|\bnach\b/i.test(s);
  s = s
    .replace(/!/g, '')
    .replace(/\bevery other (day|week|month|year)\b/i, 'every 2 $1s')
    .replace(/\bafter (\d+ (?:day|week|month|year)s?)\b/i, 'every $1')
    .replace(/\bnach (\d+ (?:tag|woche|monat|jahr)\w*)/i, 'alle $1');
  const locale = due.lang === 'de' ? 'de' : 'en';
  // A placeholder title: quick add keeps a title that is only date words as it is.
  const read = (l: 'en' | 'de') => parseQuickAdd(`x ${s}`, now, l).repeat;
  const repeat = read(locale) ?? read('en');
  if (!repeat) return null;
  return fromDone ? { ...repeat, from: 'done' as const } : repeat;
}

/**
 * Maps a Todoist account onto lists: projects (nested, archived and deleted left out) with their
 * sections, tasks and subtasks in Todoist's order, labels as tags, priorities, dates with times,
 * repeats, deadlines, reminders, completed tasks and comments.
 */
export function parseTodoist(data: TodoistData, now = new Date()): TodoistList[] {
  const timeZone = data.user?.tz_info?.timezone || undefined;
  const projects = (data.projects ?? []).filter((p) => !p.is_deleted && !p.is_archived);
  const lists = new Map<string, TodoistList>();
  const byParent = (a: { child_order: number }, b: { child_order: number }) =>
    a.child_order - b.child_order;
  const add = (p: TodoistProject, parentKey: string | null) => {
    lists.set(p.id, {
      key: p.id,
      parentKey,
      inbox: !!p.inbox_project,
      name: p.name,
      folder: null,
      description: p.description ?? '',
      board: p.view_style === 'board',
      sections: [],
      tasks: [],
      comments: [],
    });
    // Its children after it, in Todoist's order.
    for (const c of projects.filter((x) => x.parent_id === p.id).sort(byParent))
      if (!lists.has(c.id)) add(c, p.id);
  };
  // Top-level projects and those whose parent is gone (archived, deleted), then a loop's.
  const ids = new Set(projects.map((p) => p.id));
  const sorted = [...projects].sort(byParent);
  for (const p of sorted) if (!p.parent_id) add(p, null);
  for (const p of sorted) if (!lists.has(p.id) && !ids.has(p.parent_id!)) add(p, null);
  for (const p of sorted) if (!lists.has(p.id)) add(p, null);

  const sections = (data.sections ?? [])
    .filter((s) => !s.is_deleted && !s.is_archived && lists.has(s.project_id))
    .sort((a, b) => a.section_order - b.section_order);
  const sectionName = new Map<string, string>();
  for (const s of sections) {
    const list = lists.get(s.project_id)!;
    // Two sections with one name would become one here: number the second.
    let name = s.name.trim() || '—';
    for (let n = 2; list.sections.some((x) => x.toLowerCase() === name.toLowerCase()); n++)
      name = `${s.name.trim()} (${n})`;
    list.sections.push(name);
    sectionName.set(s.id, name);
  }

  // Open tasks, then completed ones that aren't among them (a subtask can be both).
  const items = new Map<string, TodoistItem>();
  for (const i of [...(data.items ?? []), ...(data.completed ?? [])])
    if (!i.is_deleted && lists.has(i.project_id) && !items.has(i.id)) items.set(i.id, i);

  const reminders = new Map<string, TodoistReminder[]>();
  for (const r of data.reminders ?? [])
    if (!r.is_deleted && r.type !== 'location')
      reminders.set(r.item_id, [...(reminders.get(r.item_id) ?? []), r]);

  // Order: tasks without a section first, then section by section; parents before their subtasks.
  const sectionOrder = new Map(sections.map((s, i) => [s.id, i + 1]));
  const children = new Map<string | null, TodoistItem[]>();
  for (const i of items.values()) {
    const parent = i.parent_id && items.has(i.parent_id) ? i.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), i]);
  }
  const ordered: TodoistItem[] = [];
  const walk = (i: TodoistItem) => {
    ordered.push(i);
    for (const c of (children.get(i.id) ?? []).sort(byParent)) walk(c);
  };
  const roots = (children.get(null) ?? []).sort(
    (a, b) =>
      (sectionOrder.get(a.section_id ?? '') ?? 0) - (sectionOrder.get(b.section_id ?? '') ?? 0) ||
      byParent(a, b),
  );
  for (const r of roots) walk(r);

  const doneAt = now.toISOString();
  for (const [order, i] of ordered.entries()) {
    const list = lists.get(i.project_id)!;
    const start = dueOf(i.due, timeZone);
    const own: number[] = [];
    for (const r of reminders.get(i.id) ?? []) {
      let minutes: number | null = null;
      if (r.type === 'relative' && typeof r.minute_offset === 'number') minutes = -r.minute_offset;
      else if (r.type === 'absolute' && start) {
        const at = dueOf(r.due, timeZone);
        if (at?.time) minutes = minutesOf(at) - minutesOf(start);
      }
      if (minutes !== null && minutes >= -60 * 24 * 366 && minutes <= 60 * 24)
        if (!own.includes(minutes)) own.push(minutes);
    }
    const repeat = start ? repeatOf(i.due, now) : null;
    const body = [
      i.description?.trim() ?? '',
      // Kept, so a repeat we can't do isn't lost without a word.
      i.due?.is_recurring && !repeat && i.due.string ? `Todoist: ${i.due.string}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const done = !!i.checked || !!i.completed_at;
    const task: ImportTask = {
      key: i.id,
      parentKey: i.parent_id && items.has(i.parent_id) ? i.parent_id : null,
      kind: 'task',
      title: i.content.trim() || '—',
      body,
      completedAt: done ? isoOf(i.completed_at, doneAt) : null,
      cancelled: false,
      start,
      reminders: start ? own.slice(0, MAX_REMINDERS) : [],
      repeat,
      priority: PRIORITY[i.priority] ?? 0,
      tags: [
        ...new Set((i.labels ?? []).map((l) => l.trim().slice(0, MAX_TAG_LENGTH)).filter(Boolean)),
      ].slice(0, MAX_TAGS),
      section: i.section_id ? (sectionName.get(i.section_id) ?? null) : null,
      checklist: null,
      order,
      pinnedAt: null,
      deadline: dueOf(i.deadline),
    };
    list.tasks.push(task);
  }

  // Comments, oldest first; a file comes as a link to Todoist's copy.
  const notes = (data.notes ?? [])
    .filter((n) => !n.is_deleted && items.has(n.item_id))
    .sort((a, b) => a.posted_at.localeCompare(b.posted_at));
  for (const n of notes) {
    const file = n.file_attachment?.file_url
      ? `[${n.file_attachment.file_name || n.file_attachment.file_url}](${n.file_attachment.file_url})`
      : '';
    const body = [n.content.trim(), file].filter(Boolean).join('\n\n');
    if (!body) continue;
    lists.get(items.get(n.item_id)!.project_id)!.comments.push({
      taskKey: n.item_id,
      body: body.slice(0, 20_000),
      postedAt: isoOf(n.posted_at, doneAt),
    });
  }
  return [...lists.values()];
}
