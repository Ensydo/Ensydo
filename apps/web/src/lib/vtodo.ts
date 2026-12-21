import ICAL from 'ical.js';
import { zonedTimeToEpoch } from '@ensydo/kernel/calendar';
import { MAX_REMINDERS, MAX_TAGS, type Due, type RepeatRule } from '@ensydo/kernel';
import type { ImportList, ImportTask } from './import';
import { parseRepeat } from './ticktick';

/**
 * Reading iCalendar files (.ics) with VTODO items: Nextcloud Tasks, Tasks.org, Thunderbird and
 * anything synced over CalDAV. One file is one list (named by X-WR-CALNAME, else the file name);
 * events are skipped. Pure, so it can be tested; `import.ts` creates the result.
 *
 * - DTSTART is the start date, DUE the deadline (the start, for a repeating task without
 *   DTSTART: our repeats step the start); dates stay dates, times move to the device's
 *   time zone (floating times stay as written, as do TZIDs this device doesn't know).
 * - RRULE: what our repeats have (every n days/weeks on weekdays/months/years, the last of the
 *   month, COUNT, UNTIL); anything else ("the second Tuesday") repeats as the plain frequency
 *   and the rule goes into the description.
 * - VALARM: reminders before the start, or before the deadline when they're related to the end
 *   (or there's no start).
 * - PRIORITY 1–4 high, 5 medium, 6–9 low. CATEGORIES are tags.
 * - STATUS COMPLETED (or a COMPLETED time, or 100 %) is done, CANCELLED closed.
 * - RELATED-TO (parent) makes subtasks. X-APPLE-SORT-ORDER, if present, is the order.
 */

export class NotICalendarError extends Error {
  override name = 'NotICalendarError';
}
/** A calendar file with events only (by `name`, for callers that load this module lazily) */
export class NoTasksError extends Error {
  override name = 'NoTasksError';
}

/** Reads an .ics file as its list (Settings › Import) */
export async function readIcs(file: File): Promise<ImportList[]> {
  return [parseVtodo(await file.text(), file.name)];
}

type Time = InstanceType<typeof ICAL.Time>;
type Prop = InstanceType<typeof ICAL.Property>;
type Comp = InstanceType<typeof ICAL.Component>;

const pad = (n: number) => String(n).padStart(2, '0');

const dateOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** A DATE or DATE-TIME property as an instant (null: floating, the device's wall clock) */
function instantOf(prop: Prop, t: Time): Date | null {
  if (t.zone === ICAL.Timezone.utcTimezone) return t.toJSDate();
  const tzid = prop.getParameter('tzid');
  if (typeof tzid !== 'string') return null;
  const at = zonedTimeToEpoch(t.year, t.month, t.day, t.hour, t.minute, t.second, tzid);
  return at === null ? null : new Date(at);
}

/** DTSTART/DUE as our floating date, with the time in the device's time zone */
function dueOf(comp: Comp, name: string): Due | null {
  const prop = comp.getFirstProperty(name);
  const t = prop?.getFirstValue() as Time | undefined;
  if (!prop || !t || typeof t.year !== 'number') return null;
  if (t.isDate) return { date: `${t.year}-${pad(t.month)}-${pad(t.day)}`, time: null };
  const at = instantOf(prop, t);
  if (at) return { date: dateOf(at), time: timeOf(at) };
  return {
    date: `${t.year}-${pad(t.month)}-${pad(t.day)}`,
    time: `${pad(t.hour)}:${pad(t.minute)}`,
  };
}

/** Our due as an instant on this device (midnight if it has no time) */
const epochOf = (d: Due) => new Date(`${d.date}T${d.time ?? '00:00'}`).getTime();

/** Minutes from the due time, in the range our reminders have */
const fits = (m: number) => m >= -60 * 24 * 366 && m <= 60 * 24;

/** VALARMs as minutes before the start (`start`) and before the deadline (`end`) */
function alarmsOf(comp: Comp, start: Due | null, deadline: Due | null) {
  const out = { start: [] as number[], end: [] as number[] };
  for (const alarm of comp.getAllSubcomponents('valarm')) {
    const prop = alarm.getFirstProperty('trigger');
    const value = prop?.getFirstValue() as unknown;
    if (!prop || !value) continue;
    let minutes: number;
    let toEnd: boolean;
    if (value instanceof ICAL.Duration) {
      const related = String(prop.getParameter('related') ?? 'START').toUpperCase();
      toEnd = related === 'END' ? !!deadline : !start;
      minutes = Math.round(value.toSeconds() / 60);
    } else if (value instanceof ICAL.Time) {
      // An absolute time: before the start if there's one, else before the deadline.
      toEnd = !start;
      const anchor = start ?? deadline;
      if (!anchor) continue;
      const at = instantOf(prop, value)?.getTime() ?? value.toJSDate().getTime();
      minutes = Math.round((at - epochOf(anchor)) / 60_000);
    } else continue;
    if (!(toEnd ? deadline : start) || !fits(minutes)) continue;
    const list = toEnd ? out.end : out.start;
    if (!list.includes(minutes) && list.length < MAX_REMINDERS) list.push(minutes);
  }
  return out;
}

/** RRULE parts our repeats carry (anything else goes into the description) */
const KNOWN = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'WKST', 'COUNT', 'UNTIL', 'BYMONTHDAY']);

/** The repeat, and the rule itself when ours can't say all of it */
function repeatOf(
  comp: Comp,
  anchor: Due | null,
): { repeat: RepeatRule | null; rest: string | null } {
  const recur = comp.getFirstPropertyValue('rrule') as InstanceType<typeof ICAL.Recur> | null;
  if (!recur || !anchor) return { repeat: null, rest: null };
  const rule = recur.toString();
  const base = parseRepeat(rule);
  if (!base) return { repeat: null, rest: rule };
  const parts = Object.fromEntries(rule.split(';').map((p) => p.split('=') as [string, string]));
  const day = Number(anchor.date.slice(8));
  const plain =
    Object.keys(parts).every((k) => KNOWN.has(k.toUpperCase())) &&
    // Weekdays only without a number ("2TU" is the second Tuesday), and only for weekly rules
    (!parts.BYDAY || (base.freq === 'weekly' && /^(?:[A-Z]{2},?)+$/i.test(parts.BYDAY))) &&
    (!parts.BYMONTHDAY ||
      (base.freq === 'monthly' && (parts.BYMONTHDAY === '-1' || Number(parts.BYMONTHDAY) === day)));
  const repeat: RepeatRule = { ...base };
  if (recur.count) repeat.left = Math.min(9999, Math.max(1, recur.count));
  if (recur.until)
    repeat.until = `${recur.until.year}-${pad(recur.until.month)}-${pad(recur.until.day)}`;
  return { repeat, rest: plain ? null : rule };
}

const PRIORITY = (p: number) => (p >= 1 && p <= 4 ? 3 : p === 5 ? 2 : p >= 6 && p <= 9 ? 1 : 0);

const text = (comp: Comp, name: string) => {
  const v = comp.getFirstPropertyValue(name);
  return typeof v === 'string' ? v.trim() : '';
};

/** The file's calendars (a file may hold several VCALENDARs) */
function calendarsOf(source: string): Comp[] {
  let jcal: unknown;
  try {
    jcal = ICAL.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new NotICalendarError('Not an iCalendar file');
  }
  const all = (Array.isArray(jcal) && Array.isArray(jcal[0]) ? jcal : [jcal]) as unknown[];
  const out = all
    .filter((j) => Array.isArray(j) && j[0] === 'vcalendar')
    .map((j) => new ICAL.Component(j as unknown[]));
  if (!out.length) throw new NotICalendarError('Not an iCalendar file');
  return out;
}

/**
 * Reads one .ics file as a list; `fileName` names it when the file doesn't. Throws
 * NotICalendarError if it isn't one, NoTasksError if it has no VTODOs.
 */
export function parseVtodo(source: string, fileName = ''): ImportList {
  const calendars = calendarsOf(source);
  const name =
    calendars.map((c) => text(c, 'x-wr-calname')).find(Boolean) ||
    fileName.replace(/\.(ics|ical|ifb|icalendar)$/i, '').trim() ||
    'Tasks';
  const todos = calendars
    .flatMap((c) => c.getAllSubcomponents('vtodo'))
    // Changed occurrences of a repeating task: the task itself is the one to bring over.
    .filter((c) => !c.getFirstProperty('recurrence-id'));
  if (!todos.length) throw new NoTasksError('No tasks in this calendar');

  const seen = new Set<string>();
  const read: (ImportTask & { sort: number | null; index: number })[] = [];
  for (const [index, comp] of todos.entries()) {
    const description = text(comp, 'description');
    const title = text(comp, 'summary') || description.split('\n')[0]!.slice(0, 200).trim();
    if (!title) continue;
    let key = text(comp, 'uid') || `#${index}`;
    while (seen.has(key)) key += "'";
    seen.add(key);
    const parent = comp
      .getAllProperties('related-to')
      .find((p) => String(p.getParameter('reltype') ?? 'PARENT').toUpperCase() === 'PARENT');
    let start = dueOf(comp, 'dtstart');
    let deadline = dueOf(comp, 'due');
    const { repeat, rest } = repeatOf(comp, start ?? deadline);
    // Our repeats step the start date: a repeating task with only a DUE starts on it instead.
    if (repeat && !start) [start, deadline] = [deadline, null];
    const alarms = alarmsOf(comp, start, deadline);
    const status = text(comp, 'status').toUpperCase();
    const completedProp = comp.getFirstProperty('completed');
    const completedTime = completedProp?.getFirstValue() as Time | undefined;
    const cancelled = status === 'CANCELLED';
    const done =
      cancelled ||
      status === 'COMPLETED' ||
      !!completedTime ||
      Number(comp.getFirstPropertyValue('percent-complete')) === 100;
    const completedAt = done
      ? (
          (completedProp && completedTime && instantOf(completedProp, completedTime)) ??
          completedTime?.toJSDate() ??
          new Date()
        ).toISOString()
      : null;
    const tags = [
      ...new Set(
        comp
          .getAllProperties('categories')
          .flatMap((p) => p.getValues())
          .map((t) => String(t).trim().replace(/^#/, ''))
          .filter(Boolean),
      ),
    ].slice(0, MAX_TAGS);
    const url = text(comp, 'url');
    const location = text(comp, 'location');
    const body = [
      description && description !== title ? description : '',
      location,
      url,
      rest ? `Repeats: RRULE:${rest}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const sort = Number(comp.getFirstPropertyValue('x-apple-sort-order'));
    read.push({
      key,
      parentKey: (parent?.getFirstValue() as string | undefined)?.trim() || null,
      kind: 'task',
      title,
      body,
      completedAt,
      cancelled,
      start,
      reminders: alarms.start,
      deadline,
      deadlineReminders: alarms.end,
      repeat,
      priority: PRIORITY(Number(comp.getFirstPropertyValue('priority')) || 0),
      tags,
      section: null,
      checklist: null,
      order: 0,
      pinnedAt: null,
      sort: Number.isFinite(sort) && comp.getFirstProperty('x-apple-sort-order') ? sort : null,
      index,
    });
  }
  // X-APPLE-SORT-ORDER first (smaller first), the rest in the file's order after them.
  read.sort(
    (a, b) =>
      (a.sort === null ? 1 : 0) - (b.sort === null ? 1 : 0) ||
      (a.sort ?? 0) - (b.sort ?? 0) ||
      a.index - b.index,
  );
  const tasks = read.map(({ sort: _s, index: _i, ...t }, order) => ({ ...t, order }));
  return { name, folder: null, sections: [], tasks };
}
