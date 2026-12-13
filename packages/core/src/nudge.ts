/**
 * The daily overdue nudge (DmxScquF): one notification a morning that sums up what's overdue,
 * on the days and at the time picked in Settings › Notifications (synced settings
 * `overdueNudge`, `overdueNudgeTime`). Worked out on the device from the records like the other
 * reminders: the server only learns the times (as opaque tokens, reminders.ts), and only for
 * mornings with something overdue, as far as the records tell now (a task done before then
 * takes its morning out with the next upload).
 */
import { localDate } from './dates';
import { resolveHabits, shiftDate, type ResolvedHabit, type WeekStart } from './habits';
import {
  daysBetween,
  nextDueDate,
  routineDayState,
  turnOf,
  type RoutineDayState,
} from './routines';
import type { SpaceInfo } from './protocol';
import type { LocalRecord } from './sync/storage';
import { currentTime } from './host';

/** On which days it comes */
export type NudgeDays = 'off' | 'daily' | 'weekdays';
export interface NudgeSetting {
  days: NudgeDays;
  /** "HH:mm", local wall-clock time */
  time: string;
}
/** Someone who never picked: every day at 9:00 */
export const DEFAULT_NUDGE: Readonly<NudgeSetting> = Object.freeze({
  days: 'daily',
  time: '09:00',
});

/**
 * The item ID the nudge's reminders carry (in the schedule, its tokens and the tab's and the
 * push's claims): no record has it, record IDs are UUIDs.
 */
export const NUDGE_ITEM = 'overdue-nudge';

/** A Do routine is behind after this many of its due days missed in a row */
export const MISSED_IN_A_ROW = 3;
/** How far back a routine's missed days are looked for */
const LOOK_BACK_DAYS = 62;

/** The user's nudge setting, from their settings record (missing or unknown: the default) */
export function nudgeSettingOf(
  fields: { overdueNudge?: string; overdueNudgeTime?: string } | null | undefined,
): NudgeSetting {
  const days = fields?.overdueNudge;
  return {
    days: days === 'off' || days === 'weekdays' ? days : DEFAULT_NUDGE.days,
    time: fields?.overdueNudgeTime ?? DEFAULT_NUDGE.time,
  };
}

/** The setting, from the records (the personal space's settings record) */
export function nudgeSetting(records: Iterable<LocalRecord>): NudgeSetting {
  for (const r of records) {
    if (r.payload?.type === 'settings') return nudgeSettingOf(r.payload.fields);
  }
  return nudgeSettingOf(null);
}

/** An overdue task: open and started on an earlier day, or past its deadline (Today's Overdue) */
export interface OverdueTask {
  id: string;
  spaceId: string;
  title: string;
  priority: number;
  /** The date it's been overdue since: its start or its deadline, whichever is earlier */
  since: string;
}

/** A routine behind: a chore past due, or a Do routine with its last due days missed */
export interface BehindRoutine {
  id: string;
  spaceId: string;
  name: string;
  /** 'due': a chore, `days` past its due date; 'missed': `days` due days missed in a row */
  why: 'due' | 'missed';
  days: number;
}

export interface Overdue {
  /** The oldest first, then higher priority */
  tasks: OverdueTask[];
  /** The longest behind first */
  routines: BehindRoutine[];
}

/** What can be overdue, worked out once for any number of days */
interface Candidates {
  tasks: OverdueTask[];
  routines: ResolvedHabit[];
  /**
   * Each routine's day states as worked out so far, by routine and day: a day before the morning
   * asked about reads the same whichever later morning asks (routineDayState only tells today
   * from earlier days), so the mornings of a schedule share them.
   */
  states: Map<string, Map<string, RoutineDayState>>;
}

/**
 * This user's ID: the personal space's, which only records of their own are in (the settings,
 * a routine's own preferences, a reminder seen). Null when there are none of them yet.
 */
function meOf(records: LocalRecord[]): string | null {
  for (const r of records) {
    const t = r.payload?.type;
    if (t === 'settings' || t === 'habitPrefs' || t === 'reminderSeen') return r.spaceId;
  }
  return null;
}

/**
 * (6p0xZrPZ) The lists this user only watches (a viewer: someone else's routine): nothing in them
 * is theirs to catch up on, so the nudge leaves them out.
 */
export function watchedLists(
  spaces: readonly Pick<SpaceInfo, 'id' | 'kind' | 'role'>[],
): ReadonlySet<string> {
  return new Set(spaces.filter((s) => s.kind === 'list' && s.role === 'viewer').map((s) => s.id));
}

function candidates(
  records: Iterable<LocalRecord>,
  watched: ReadonlySet<string> = new Set(),
): Candidates {
  const all = [...records];
  // Lists in the trash or archived: not in Today, so not overdue either. Nor lists this user only
  // watches (6p0xZrPZ): someone else's routine, not theirs to catch up on.
  const closed = new Set<string>(watched);
  for (const r of all) {
    const p = r.payload;
    if (p?.type === 'list' && (p.fields.deletedAt || p.fields.archivedAt)) closed.add(r.spaceId);
  }
  const tasks: OverdueTask[] = [];
  for (const r of all) {
    const p = r.payload;
    if (p?.type !== 'item' || closed.has(r.spaceId)) continue;
    const f = p.fields;
    if ((f.kind ?? 'task') !== 'task' || f.completedAt || f.deletedAt) continue;
    const dates = [f.start?.date, f.deadline?.date].filter((d): d is string => !!d);
    if (!dates.length) continue;
    tasks.push({
      id: r.id,
      spaceId: r.spaceId,
      title: f.title ?? '',
      priority: f.priority ?? 0,
      since: dates.sort()[0]!,
    });
  }
  const me = meOf(all);
  const routines = [...resolveHabits(all, me).values()].filter((h) => {
    if (h.archivedAt || h.fields.deletedAt || !h.takesPart || h.routine.kind === 'avoid')
      return false;
    if (h.listId && closed.has(h.listId)) return false;
    // A shared chore that's someone else's turn (or theirs alone) isn't this user's to catch up.
    const turn = h.listId && h.routine.kind === 'chore' ? turnOf(h) : null;
    return !turn || !me || turn === me;
  });
  return { tasks, routines, states: new Map() };
}

/**
 * How far a routine is behind on the morning of `date`, as if nothing were checked in from now
 * on (the days up to then without a check-in count as missed): null if it isn't.
 */
function behind(
  h: ResolvedHabit,
  date: string,
  weekStart: WeekStart,
  states: Map<string, RoutineDayState>,
): Omit<BehindRoutine, 'id' | 'spaceId' | 'name'> | null {
  const r = h.routine;
  const o = r.often;
  if (r.kind === 'chore' && o.type === 'every' && o.from === 'done') {
    const due = nextDueDate(h.data);
    return due && due < date ? { why: 'due', days: daysBetween(due, date) } : null;
  }
  // Its last due days before `date` (days it isn't due on don't count): missed in a row?
  let missed = 0;
  let first = date;
  for (let i = 1; i <= LOOK_BACK_DAYS; i++) {
    const day = shiftDate(date, -i);
    let state = states.get(day);
    if (state === undefined) {
      state = routineDayState(h.data, day, date, weekStart);
      states.set(day, state);
    }
    if (state === 'off') continue;
    if (state !== 'missed' && state !== 'overdue') break;
    missed++;
    first = day;
  }
  if (r.kind === 'chore') return missed ? { why: 'due', days: daysBetween(first, date) } : null;
  return missed >= MISSED_IN_A_ROW ? { why: 'missed', days: missed } : null;
}

function overdueFrom(c: Candidates, date: string, weekStart: WeekStart): Overdue {
  const tasks = c.tasks
    .filter((t) => t.since < date)
    .sort(
      (a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0) || b.priority - a.priority,
    );
  const routines: BehindRoutine[] = [];
  for (const h of c.routines) {
    let states = c.states.get(h.id);
    if (!states) c.states.set(h.id, (states = new Map()));
    const b = behind(h, date, weekStart, states);
    if (b) routines.push({ id: h.id, spaceId: h.spaceId, name: h.fields.name ?? '', ...b });
  }
  routines.sort((a, b) => b.days - a.days);
  return { tasks, routines };
}

/**
 * What's overdue on the morning of `date` ("YYYY-MM-DD"): open tasks started on an earlier day or
 * past their deadline, chores past due, Do routines with their last MISSED_IN_A_ROW due days
 * missed. For a later day, as if nothing were done or checked in until then.
 */
export function overdueOn(
  records: Iterable<LocalRecord>,
  date: string,
  weekStart: WeekStart = 1,
  /** The lists this user only watches (`watchedLists`): left out */
  watched?: ReadonlySet<string>,
): Overdue {
  return overdueFrom(candidates(records, watched), date, weekStart);
}

/** Whether the nudge comes on a day, by the setting (weekdays: Monday to Friday) */
function nudgeDay(s: NudgeSetting, date: string): boolean {
  if (s.days === 'off') return false;
  if (s.days === 'daily') return true;
  const day = new Date(`${date}T12:00`).getDay();
  return day !== 0 && day !== 6;
}

/** One morning's nudge: when, and the day */
export interface NudgeTime {
  at: Date;
  date: string;
}

/**
 * When the nudge comes after `now`, over the next `days` days (today's too, if its time is still
 * to come): on the days the setting picks, at its time, when something is overdue then (as the
 * records are now). Once something is, it stays so until it's done, so only the first such
 * morning is worked out; every later one has a nudge too.
 */
export function nudgeTimes(
  records: Iterable<LocalRecord>,
  now = currentTime(),
  weekStart: WeekStart = 1,
  days = 35,
  setting = nudgeSetting(records),
  /** The lists this user only watches (`watchedLists`): left out */
  watched?: ReadonlySet<string>,
): NudgeTime[] {
  return morningsFrom(candidates(records, watched), now, weekStart, days, setting);
}

function morningsFrom(
  c: Candidates,
  now: number,
  weekStart: WeekStart,
  days: number,
  setting: NudgeSetting,
): NudgeTime[] {
  if (setting.days === 'off' || (!c.tasks.length && !c.routines.length)) return [];
  const today = localDate(new Date(now));
  const out: NudgeTime[] = [];
  let found = false;
  for (let i = 0; i < days; i++) {
    const date = shiftDate(today, i);
    if (!nudgeDay(setting, date)) continue;
    const at = new Date(`${date}T${setting.time}`);
    if (Number.isNaN(at.getTime()) || +at <= now) continue;
    if (!found) {
      const o = overdueFrom(c, date, weekStart);
      found = o.tasks.length > 0 || o.routines.length > 0;
    }
    if (found) out.push({ at, date });
  }
  return out;
}

/** A nudge with what's overdue that morning (the Android app's snapshot carries its text) */
export interface Nudge extends NudgeTime {
  overdue: Overdue;
}

/** `nudgeTimes`, each with what's overdue then */
export function nudges(
  records: Iterable<LocalRecord>,
  now = currentTime(),
  weekStart: WeekStart = 1,
  days = 35,
  setting = nudgeSetting(records),
  /** The lists this user only watches (`watchedLists`): left out */
  watched?: ReadonlySet<string>,
): Nudge[] {
  const c = candidates(records, watched);
  return morningsFrom(c, now, weekStart, days, setting).map((t) => ({
    ...t,
    overdue: overdueFrom(c, t.date, weekStart),
  }));
}
