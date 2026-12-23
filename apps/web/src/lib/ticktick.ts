import { withLast, type Due, type Repeat } from '@ensydo/kernel';

/**
 * Reading a TickTick backup (Settings → Account → Generate backup: a CSV file). Pure, so it can
 * be tested; `import.ts` turns the result into lists and tasks. Columns are found by their
 * header, so an export with more or fewer columns still reads.
 */

export interface TickTickTask {
  /** TickTick's task ID, for subtasks (parentId) */
  key: string;
  parentKey: string | null;
  /** TickTick's notes (Kind NOTE) are notes here: no date, priority or completion */
  kind: 'task' | 'note';
  title: string;
  body: string;
  completedAt: string | null;
  /** TickTick's Won't Do (status -1): closed, not done */
  cancelled: boolean;
  start: Due | null;
  reminders: number[];
  repeat: Repeat | null;
  /** Ours: 0 none … 3 high */
  priority: number;
  tags: string[];
  /** The kanban column it's in, if any: a section here */
  section: string | null;
  /** Checklist lines, if it's a checklist */
  checklist: { text: string; done: boolean }[] | null;
  /** TickTick's order within its list (smaller first) */
  order: number;
  /** When it was pinned, if it is (pinned tasks show first, by this) */
  pinnedAt: string | null;
}

export interface TickTickList {
  name: string;
  /** TickTick's folder: here a list it's inside */
  folder: string | null;
  /** Archived in the backup: goes to the archive here */
  archived?: boolean;
  /** Sections in order of first appearance */
  sections: string[];
  tasks: TickTickTask[];
}

/** RFC 4180 CSV: quoted fields with commas, doubled quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Local date and time of an instant in a time zone. */
export function localParts(at: Date, timeZone: string | undefined) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
  } catch {
    // An unknown time zone: the device's.
    return localParts(at, undefined);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}

/** "2024-03-01T23:00:00+0000", "2024-03-01 09:00:00", "2024-03-01T09:00:00Z" */
export function parseInstant(s: string): Date | null {
  const t = s.trim();
  if (!t) return null;
  const iso = t.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const d = new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "TRIGGER:-PT30M", "TRIGGER:P0DT9H0M0S": minutes from the due time (midnight if all day). */
export function parseTriggers(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(
    /(-?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/g,
  )) {
    if (m[0] === 'P' || m[0] === '-P') continue;
    const [, sign, w, d, h, min] = m;
    const minutes =
      (Number(w ?? 0) * 7 * 24 + Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(min ?? 0);
    const value = sign === '-' ? -minutes : minutes;
    if (value >= -60 * 24 * 366 && value <= 60 * 24 && !out.includes(value)) out.push(value);
  }
  return out.slice(0, 10);
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE" → our repeat; null for what we can't repeat.
 * BYMONTHDAY=-1 is a monthly rule on the last day.
 */
export function parseRepeat(s: string): Repeat | null {
  const rule = s.trim().replace(/^RRULE:/i, '');
  if (!rule) return null;
  const parts = Object.fromEntries(
    rule.split(';').map((p) => p.split('=') as [string, string]),
  ) as Record<string, string | undefined>;
  const freqs: Record<string, Repeat['freq'] | undefined> = {
    DAILY: 'daily',
    WEEKLY: 'weekly',
    MONTHLY: 'monthly',
    YEARLY: 'yearly',
  };
  const freq = freqs[(parts.FREQ ?? '').toUpperCase()];
  if (!freq) return null;
  const interval = Math.min(999, Math.max(1, Math.floor(Number(parts.INTERVAL ?? 1)) || 1));
  const days = (parts.BYDAY ?? '')
    .split(',')
    .map((d) => DAYS.indexOf(d.trim().slice(-2).toUpperCase()))
    .filter((d) => d >= 0);
  if (freq === 'monthly' && parts.BYMONTHDAY?.trim() === '-1')
    return withLast({ freq, interval }, true);
  return freq === 'weekly' && days.length ? { freq, interval, days } : { freq, interval };
}

/** TickTick's priorities are 0, 1, 3 and 5. */
const PRIORITY: Record<string, number> = { '1': 1, '3': 2, '5': 3 };

/** Checklist lines in TickTick's content: "▫open" and "▪done" (or Markdown checkboxes). */
function splitItems(content: string) {
  const items: { text: string; done: boolean }[] = [];
  const rest: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    const m = /^\s*(?:([▫▪])|[-*]\s+\[([ xX])\])\s?(.*)$/.exec(line);
    if (m) items.push({ text: m[3]!.trim(), done: m[1] ? m[1] === '▪' : m[2] !== ' ' });
    else rest.push(line);
  }
  return { body: rest.join('\n').trim(), items };
}

/**
 * The pin column, if the backup has one: TickTick's headers aren't documented and change between
 * versions ("Pinned", "Is Pinned", "Pinned Time", …), so any header naming a pin counts.
 */
const pinColumn = (header: string[]) => header.findIndex((h) => /\bpin(ned)?\b/i.test(h));

/** A pin cell: a time it was pinned, a yes, or nothing ("", "0", "N", "false", -1). */
function pinOf(value: string, fallback: Date): string | null {
  const v = value.trim();
  if (!v || /^(0|-1|n|no|false|null)$/i.test(v)) return null;
  // Epoch milliseconds, as TickTick's own pinnedTime.
  if (/^\d{12,}$/.test(v)) return new Date(Number(v)).toISOString();
  return (parseInstant(v) ?? fallback).toISOString();
}

/**
 * The list-archived column, if the backup has one. TickTick's backups don't document one, and the
 * known exports (Version 7.1) have none: any header naming an archive counts ("Archived",
 * "List Archived", "Is Archived", …). Not Status: its 2 ("Archived" in the legend) is a task's.
 */
const archiveColumn = (header: string[]) =>
  header.findIndex((h) => /archiv/i.test(h) && !/^status$/i.test(h.trim()));

/** An archive cell: a yes or a time ("", "0", "N", "false", -1: not archived). */
const isArchived = (value: string) => {
  const v = value.trim();
  return !!v && !/^(0|-1|n|no|false|null)$/i.test(v);
};

/** Reads a TickTick backup. Throws if it doesn't look like one. */
export function parseTickTick(text: string): TickTickList[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const at = rows.findIndex(
    (r) => r.includes('List Name') && r.includes('Title') && r.includes('Folder Name'),
  );
  if (at < 0) throw new Error('Not a TickTick backup');
  const header = rows[at]!;
  const col = (name: string) => header.indexOf(name);
  const pin = pinColumn(header);
  const archive = archiveColumn(header);
  // Pins without a time keep the backup's order: one millisecond apart.
  let pinned = 0;
  const pinBase = Date.now();
  const lists = new Map<string, TickTickList>();
  for (const r of rows.slice(at + 1)) {
    const get = (name: string) => (col(name) >= 0 ? (r[col(name)] ?? '') : '').trim();
    const title = get('Title');
    const listName = get('List Name');
    if (!listName || (!title && !get('Content'))) continue;
    const folder = get('Folder Name') || null;
    const listKey = `${folder ?? ''}\u0000${listName}`;
    let list = lists.get(listKey);
    if (!list) {
      list = { name: listName, folder, archived: false, sections: [], tasks: [] };
      lists.set(listKey, list);
    }
    if (archive >= 0 && isArchived(r[archive] ?? '')) list.archived = true;
    const timeZone = get('Timezone') || undefined;
    const allDay = /^(true|y|yes|1)$/i.test(get('Is All Day'));
    const dueAt = parseInstant(get('Due Date')) ?? parseInstant(get('Start Date'));
    const local = dueAt && localParts(dueAt, timeZone);
    const due: Due | null = local ? { date: local.date, time: allDay ? null : local.time } : null;
    const note = get('Kind').toUpperCase() === 'NOTE';
    const pinnedAt = pin >= 0 ? pinOf(r[pin] ?? '', new Date(pinBase + pinned)) : null;
    if (pinnedAt) pinned++;
    const isChecklist = get('Is Check list').toUpperCase() === 'Y' || get('Kind') === 'CHECKLIST';
    const content = r[col('Content')] ?? '';
    const split = isChecklist ? splitItems(content) : null;
    const status = get('Status');
    const cancelled = !note && status === '-1';
    const done = !note && (status === '1' || status === '2' || cancelled);
    const section = get('Column Name') || null;
    if (section && !list.sections.includes(section)) list.sections.push(section);
    list.tasks.push({
      key: get('taskId') || `${listKey}:${list.tasks.length}`,
      parentKey: get('parentId') || null,
      kind: note ? 'note' : 'task',
      title: title || content.split('\n')[0]!.slice(0, 200),
      body: split ? split.body : content.trim(),
      completedAt: done ? (parseInstant(get('Completed Time')) ?? new Date()).toISOString() : null,
      cancelled,
      start: note ? null : due,
      reminders: due && !note ? parseTriggers(get('Reminder')) : [],
      repeat: due && !note ? parseRepeat(get('Repeat')) : null,
      priority: note ? 0 : (PRIORITY[get('Priority').replace(/^p/i, '')] ?? 0),
      tags: get('Tags')
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean),
      section,
      checklist: split?.items.length ? split.items : null,
      order: Number(get('Order')) || 0,
      pinnedAt,
    });
  }
  return [...lists.values()];
}
