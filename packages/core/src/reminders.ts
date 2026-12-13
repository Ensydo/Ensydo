import { addDays, localDate } from './dates';
import { resolveHabits, type ResolvedHabit, shiftDate, type WeekStart } from './habits';
import { reminderTokenWith } from './keys';
import { oldReminderToken } from './legacy-labels';
import { NUDGE_ITEM, nudgeTimes } from './nudge';
import type { EventReminder } from './event-reminders';
import { MAX_SCHEDULED_REMINDERS, type ScheduledReminder } from './protocol';
import { advance, anchored, joinRepeat, nextOccurrence } from './repeat';
import { dayProgress, isDueOn } from './routines';
import {
  streakEndsOn,
  streakFireTimes,
  streakSetting,
  type StreakSetting,
} from './streak-reminder';
import type { Due, ItemFields } from './schema';
import { sodium } from './sodium';
import type { LocalRecord, StorageAdapter } from './sync/storage';
import { fromBase64, toBase64 } from './encoding';
import { currentDate, currentTime } from './host';

/**
 * When a due date is, in this device's time zone: its time, or midnight for an all-day task.
 * Due dates are floating (no zone), so they stay at the same wall-clock time when travelling.
 */
export function dueAnchor(due: Due): Date {
  // Without an offset, the date-time form is parsed as local time.
  return new Date(`${due.date}T${due.time ?? '00:00'}`);
}

/**
 * When a reminder `minutes` from a due date fires. For an all-day due the offset is whole days
 * and a time of day ("2 days before, 9:00"), so it's counted on the wall clock and stays at 9:00
 * across a DST change; for a timed due it's a span of real time ("1 hour before").
 */
export function reminderAt(due: Due, minutes: number): Date {
  if (due.time) return new Date(dueAnchor(due).getTime() + minutes * 60_000);
  const [y, m, d] = due.date.split('-').map(Number) as [number, number, number];
  const days = Math.floor(minutes / 1440);
  return new Date(y, m - 1, d + days, 0, minutes - days * 1440);
}

/**
 * What a reminder is for: before the start, before the deadline, a snooze, a habit's time, or
 * the last day of a routine's streak (streak-reminder.ts)
 */
export type ReminderSource = 'start' | 'deadline' | 'snooze' | 'habit' | 'streak';

/** When a reminder fires, and what for */
export interface FireTime {
  at: Date;
  source: ReminderSource;
}

/** The times an item's reminders fire (before its start and its deadline), in order, including a snooze. */
export function fireTimes(fields: ItemFields): Date[] {
  return taggedFireTimes(fields).map((f) => f.at);
}

/** Like `fireTimes`, with what each one is for. */
export function taggedFireTimes(fields: ItemFields): FireTime[] {
  const times: FireTime[] = [];
  const start = fields.start;
  if (start) {
    for (const minutes of new Set(fields.reminders ?? [])) {
      times.push({ at: reminderAt(start, minutes), source: 'start' });
    }
  }
  const deadline = fields.deadline;
  if (deadline) {
    for (const minutes of new Set(fields.deadlineReminders ?? [])) {
      times.push({ at: reminderAt(deadline, minutes), source: 'deadline' });
    }
  }
  const snoozed = fields.snoozedUntil;
  if (snoozed) times.push({ at: new Date(snoozed), source: 'snooze' });
  return times.filter((t) => !Number.isNaN(t.at.getTime())).sort((a, b) => +a.at - +b.at);
}

/**
 * How many days ahead the reminders of habits and on-schedule repeats are worked out, for the
 * server's schedule too (renewed on every sync and upload). As long as the Android app's snapshot:
 * a web or email-reminder user away for a week still gets their daily ones; after that it ends until a client runs again.
 */
export const REMINDER_HORIZON_DAYS = 35;
/** A repeat's occurrences in the schedule, at most: a daily one over the horizon */
const MAX_OCCURRENCES = REMINDER_HORIZON_DAYS + 2;

/** No streak reminders (callers without the user's setting) */
const NO_STREAK: StreakSetting = { on: false, time: '' };

/**
 * When a habit's reminders fire in the coming days: at this user's times on each day it's due and
 * not done (or skipped) yet. Weekly goals remind every day until the week's goal is met, chores
 * every day from their due date until done; Avoid never. None for a habit they don't take part
 * in (an Each-of-us one they haven't joined). With the user's `streak` setting, the streak
 * reminders too (streak-reminder.ts).
 */
export function habitFireTimes(
  h: ResolvedHabit,
  now = currentDate(),
  weekStart: WeekStart = 1,
  days = REMINDER_HORIZON_DAYS,
  streak: StreakSetting = NO_STREAK,
): Date[] {
  return habitTaggedTimes(h, now, weekStart, days, streak).map((t) => t.at);
}

/**
 * Like `habitFireTimes`, with what each is for: 'habit' (the user's times) or 'streak'; one at
 * the same time as the user's is the streak's. `streakToday`: the day the streak is worked out
 * on, when `now` looks back (the Android snapshot's): the real today, not the earlier one's.
 */
export function habitTaggedTimes(
  h: ResolvedHabit,
  now = currentDate(),
  weekStart: WeekStart = 1,
  days = REMINDER_HORIZON_DAYS,
  streak: StreakSetting = NO_STREAK,
  streakToday = localDate(now),
): FireTime[] {
  const today = localDate(now);
  const byTime = new Map<number, FireTime>();
  if (reminds(h))
    for (let i = 0; i < days; i++) {
      for (const t of habitDayTimes(h, shiftDate(today, i), weekStart))
        if (+t > now.getTime()) byTime.set(+t, { at: t, source: 'habit' });
    }
  for (const t of streakFireTimes(h, streak, now, weekStart, days, streakToday))
    byTime.set(+t, { at: t, source: 'streak' });
  return [...byTime.values()].sort((a, b) => +a.at - +b.at);
}

const reminds = (h: ResolvedHabit) =>
  !h.archivedAt && !h.fields.deletedAt && h.takesPart && h.reminders.length > 0;

/** A habit's reminder times on a day, if it's due then and not done (or skipped) yet. */
function habitDayTimes(r: ResolvedHabit, date: string, weekStart: WeekStart): Date[] {
  const h = r.data;
  // Due that day (routines.ts: Do on its days or until its period's goal is met, a chore from its
  // due date; Avoid never reminds) and not done or skipped yet: an amount reminds until it's all
  // there, not only until the first step (4hmBGNL8).
  if (!isDueOn(h, date, weekStart) || h.checkins[date]?.skipped) return [];
  if (dayProgress(h, date).fraction >= 1) return [];
  const times: Date[] = [];
  for (const time of new Set(r.reminders)) {
    const t = new Date(`${date}T${time}`);
    if (!Number.isNaN(t.getTime())) times.push(t);
  }
  return times.sort((a, b) => +a - +b);
}

/**
 * Every upcoming reminder of open tasks and of habits, with their list and task, and the daily
 * overdue nudge's (nudge.ts; item NUDGE_ITEM, no list): the open tab's schedule
 * (tab-reminders.ts). Computed from the decrypted records; the nearest ones first.
 */
export function scheduledReminders(
  records: LocalRecord[],
  now = currentTime(),
  max = MAX_SCHEDULED_REMINDERS,
  weekStart: WeekStart = 1,
  /** This device's event reminders (event-reminders.ts; item `event:…`, no list) */
  events: readonly EventReminder[] = [],
  /** The lists this user only watches (nudge.ts `watchedLists`): no nudge for them */
  watched?: ReadonlySet<string>,
): { space_id: string; item_id: string; fire_at: string }[] {
  const all = [
    ...reminderTimeline(records, now, Infinity, now, weekStart).map((r) => ({
      at: r.at,
      spaceId: r.spaceId,
      id: r.id,
    })),
    ...nudgeTimes(records, now, weekStart, REMINDER_HORIZON_DAYS, undefined, watched).map((n) => ({
      at: n.at,
      spaceId: '',
      id: NUDGE_ITEM,
    })),
    ...events
      .filter((e) => e.at >= now)
      .map((e) => ({ at: new Date(e.at), spaceId: '', id: e.id })),
  ];
  return all
    .sort((a, b) => +a.at - +b.at)
    .slice(0, max)
    .map((r) => ({ space_id: r.spaceId, item_id: r.id, fire_at: r.at.toISOString() }));
}

/**
 * The same reminders for the server to send as Web Push and email: each only a time and an
 * opaque token (`reminderToken` with the reminder key), so it learns when, not what.
 */
export async function reminderSchedule(
  records: LocalRecord[],
  key: Uint8Array,
  now = currentTime(),
  max = MAX_SCHEDULED_REMINDERS,
  weekStart: WeekStart = 1,
  /** The lists this user only watches (nudge.ts `watchedLists`) */
  watched?: ReadonlySet<string>,
): Promise<ScheduledReminder[]> {
  const s = await sodium();
  return scheduledReminders(records, now, max, weekStart, [], watched).map((r) => ({
    token: reminderTokenWith(s, key, r.item_id, r.fire_at),
    fire_at: r.fire_at,
  }));
}

/**
 * This device's external calendar event reminders (event-reminders.ts) as the server keeps them,
 * in their own slot beside the tasks' (PutRemindersSchema's `events`): the coming ones, nearest
 * first, as opaque tokens and times.
 */
export async function eventSchedule(
  events: readonly EventReminder[],
  key: Uint8Array,
  now = currentTime(),
  max = MAX_SCHEDULED_REMINDERS,
): Promise<ScheduledReminder[]> {
  const s = await sodium();
  return events
    .filter((e) => e.at >= now)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    .slice(0, max)
    .map((e) => {
      const fire_at = new Date(e.at).toISOString();
      return { token: reminderTokenWith(s, key, e.id, fire_at), fire_at };
    });
}

/**
 * The task or habit a reminder's token names, among the local records: each one's token for
 * that fire time is worked out and compared (a hash each, fast even for thousands). Matches
 * whatever the task's dates are now; null if it isn't here (not synced yet, deleted for good).
 */
export async function findReminder(
  records: LocalRecord[],
  key: Uint8Array | null,
  token: string,
  fireAt: string | number,
  /** The reminder key from before (todo's labels): tokens of pushes and emails sent before */
  oldKey?: Uint8Array | null,
  /** This device's event reminders (event-reminders.ts) */
  events: readonly EventReminder[] = [],
): Promise<{ spaceId: string; itemId: string } | null> {
  // The overdue nudge's (nudge.ts): no record, item NUDGE_ITEM
  const s = await sodium();
  const at = typeof fireAt === 'number' ? fireAt : Date.parse(fireAt);
  if (key && reminderTokenWith(s, key, NUDGE_ITEM, at) === token)
    return { spaceId: '', itemId: NUDGE_ITEM };
  // An event's: only those firing then
  if (key)
    for (const e of events)
      if (e.at === at && reminderTokenWith(s, key, e.id, at) === token)
        return { spaceId: '', itemId: e.id };
  for (const r of records) {
    const type = r.payload?.type;
    if (type !== 'item' && type !== 'habit') continue;
    if (
      (key && reminderTokenWith(s, key, r.id, at) === token) ||
      (oldKey && oldReminderToken(s, oldKey, r.id, at) === token)
    )
      return { spaceId: r.spaceId, itemId: r.id };
  }
  return null;
}

/** One reminder of a task or a habit, for the Reminders tool (and, from now on, the schedule) */
export interface TimelineEntry {
  spaceId: string;
  /** The task's or the habit's ID */
  id: string;
  type: 'item' | 'habit';
  at: Date;
  source: ReminderSource;
  /** Which occurrence: its start date for a task ("" without one), the day for a habit */
  occ: string;
}

/**
 * The reminders of open tasks and of habits from `from` to `to`, in order, worked out from the
 * records as they are (nothing is logged, by design). Those up to `now` are the ones
 * that fired and still wait: the task is still open (a repeat's missed occurrences included,
 * none from before a snooze, which put them off) or the habit isn't done today. Past habit
 * reminders only count today's: an earlier day can't be made up.
 */
export function reminderTimeline(
  records: LocalRecord[],
  from: number,
  to: number,
  now = currentTime(),
  weekStart: WeekStart = 1,
): TimelineEntry[] {
  const trashedLists = new Set<string>();
  for (const r of records) {
    if (r.payload?.type === 'list' && r.payload.fields.deletedAt) trashedLists.add(r.spaceId);
  }
  const out: TimelineEntry[] = [];
  const streak = streakSetting(records);
  const inRange = (t: Date) => +t >= from && +t <= to;
  // Worked out only as far as asked for (the Reminders tool shows a week), at most the horizon.
  const horizon = now + REMINDER_HORIZON_DAYS * 86_400_000;
  const habitDays = Math.max(
    0,
    Math.min(REMINDER_HORIZON_DAYS, Math.ceil((to - now) / 86_400_000) + 1),
  );
  for (const h of resolveHabits(records).values()) {
    const habit = {
      spaceId: h.spaceId,
      id: h.id,
      type: 'habit' as const,
      source: 'habit' as const,
    };
    if (h.listId && trashedLists.has(h.listId)) continue;
    if (from <= now) {
      const today = localDate(new Date(now));
      const fired = new Map<number, TimelineEntry>();
      if (reminds(h))
        for (const t of habitDayTimes(h, today, weekStart))
          if (+t <= now && inRange(t)) fired.set(+t, { ...habit, at: t, occ: today });
      // Today's streak reminder, fired and still waiting (the streak still ends today).
      const at = new Date(`${today}T${streak.time}`);
      if (streak.on && +at <= now && inRange(at) && streakEndsOn(h, today, today, weekStart))
        fired.set(+at, { ...habit, at, source: 'streak', occ: today });
      out.push(...fired.values());
    }
    for (const t of habitTaggedTimes(h, new Date(now), weekStart, habitDays, streak))
      if (inRange(t.at)) out.push({ ...habit, at: t.at, source: t.source, occ: localDate(t.at) });
  }
  for (const r of records) {
    const p = r.payload;
    const base = { spaceId: r.spaceId, id: r.id };
    if (p?.type !== 'item' || trashedLists.has(r.spaceId)) continue;
    const f = p.fields;
    if (!itemReminds(f)) continue;
    const task = { ...base, type: 'item' as const };
    const every = remindsEveryOccurrence(f);
    if (from <= now) {
      const snoozed = f.snoozedUntil ? Date.parse(f.snoozedUntil) : NaN;
      const past = every
        ? pastOccurrences(f, now)
        : [{ occ: f.start?.date ?? '', fires: taggedFireTimes(f) }];
      for (const o of past)
        for (const t of o.fires) {
          if (+t.at > now || !inRange(t.at)) continue;
          // Put off by a later snooze (the snooze itself waits in its place).
          if (t.source !== 'snooze' && +t.at < snoozed) continue;
          out.push({ ...task, at: t.at, source: t.source, occ: o.occ });
        }
    }
    // An on-schedule repeat reminds at every occurrence, ticked off or not.
    const coming = every
      ? taggedOccurrences(f, new Date(now), new Date(Math.min(to, horizon)), MAX_OCCURRENCES)
      : [{ occ: f.start?.date ?? '', fires: taggedFireTimes(f) }];
    for (const o of coming)
      for (const t of o.fires)
        if (+t.at > now && inRange(t.at))
          out.push({ ...task, at: t.at, source: t.source, occ: o.occ });
  }
  // Equal times by ID (and one record's in their order), whatever order the records came in.
  return out.sort((a, b) => +a.at - +b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Whether a record has a part in `reminderTimeline`, `scheduledReminders` (the overdue nudge's
 * too: open tasks with a date, archived lists, the settings) and `remindersSeen`: given only these
 * records they work out the same as given all (the view keeps them, so the reminders needn't go
 * through every record after each change).
 */
export function concernsReminders(r: LocalRecord): boolean {
  const p = r.payload;
  switch (p?.type) {
    case 'habit':
    case 'habitLog':
    case 'habitPrefs':
    case 'reminderSeen':
    case 'settings':
      return true;
    case 'list':
      return !!p.fields.deletedAt || !!p.fields.archivedAt;
    case 'item': {
      const f = p.fields;
      return (
        (f.kind ?? 'task') === 'task' &&
        !f.completedAt &&
        !f.deletedAt &&
        (!!f.start || !!f.deadline || !!f.snoozedUntil)
      );
    }
    default:
      return false;
  }
}

/** Whether an item has reminders of its own to fire: an open task with some, or a snooze */
export function itemReminds(f: ItemFields): boolean {
  return (
    (f.kind ?? 'task') === 'task' &&
    !f.completedAt &&
    !f.deletedAt &&
    ((!!f.start && !!f.reminders?.length) ||
      (!!f.deadline && !!f.deadlineReminders?.length) ||
      !!f.snoozedUntil)
  );
}

/**
 * An on-schedule repeat's occurrences from its open one up to today, each with its reminders:
 * the ones it missed while nobody ticked it off (the open one with its snooze).
 */
function pastOccurrences(fields: ItemFields, now: number): { occ: string; fires: FireTime[] }[] {
  const first = fields.start!;
  const out = [{ occ: first.date, fires: taggedFireTimes(fields) }];
  const joined = joinRepeat(fields.repeat, fields.repeatEnd);
  if (!joined) return out;
  const rule = anchored(first.date, joined);
  const today = localDate(new Date(now));
  let date = first.date;
  for (let i = 0; i < 400; i++) {
    date = nextOccurrence(date, rule);
    if (date > today || (rule.until !== undefined && date > rule.until)) break;
    out.push({ occ: date, fires: taggedFireTimes(shifted(fields, date)) });
  }
  return out;
}

/** A task's fields as if it had moved on to the occurrence on `date` (no snooze) */
function shifted(fields: ItemFields, date: string): ItemFields {
  const first = fields.start!;
  const shift = Math.round((Date.parse(date) - Date.parse(first.date)) / 86_400_000);
  return {
    ...fields,
    start: { ...first, date },
    deadline: fields.deadline
      ? { ...fields.deadline, date: addDays(fields.deadline.date, shift) }
      : fields.deadline,
    snoozedUntil: null,
  };
}

/**
 * Whether a task reminds at each of its occurrences even while an earlier one is still open: an
 * on-schedule repeat (a missed Done mustn't silence a daily
 * reminder). One repeating after completion has no next date until it's done.
 */
export function remindsEveryOccurrence(fields: ItemFields): boolean {
  return (
    !!fields.start && !!fields.repeat && fields.repeat.from !== 'done' && !fields.repeatEnd?.paused
  );
}

/** One occurrence of a repeating task (or a task's only one) and when its reminders fire. */
export interface Occurrence {
  /** Its start date ("" without one): which occurrence a Done outside the app was for */
  occ: string;
  times: Date[];
}

/**
 * A task's reminders, by occurrence: the current one (with a snooze), then, for a repeating
 * task, the next ones as if each were done on its day, up to `until` (at least one, at most
 * `max`). The Android app keeps them so a repeating task's next reminder fires after a Done in
 * the notification even if the app's code never runs to move the task on.
 */
export function occurrences(fields: ItemFields, now: Date, until: Date, max = 10): Occurrence[] {
  return taggedOccurrences(fields, now, until, max).map((o) => ({
    occ: o.occ,
    times: o.fires.map((f) => f.at),
  }));
}

function taggedOccurrences(
  fields: ItemFields,
  now: Date,
  until: Date,
  max = 10,
): { occ: string; fires: FireTime[] }[] {
  const out = [{ occ: fields.start?.date ?? '', fires: taggedFireTimes(fields) }];
  const first = fields.start;
  let rule = joinRepeat(fields.repeat, fields.repeatEnd);
  if (!first || !rule) return out;
  const today = localDate(now);
  const limit = localDate(until);
  let date = first.date;
  for (let i = 1; i < max; i++) {
    // Done on its day, or today if it's late (as completeItem moves it on).
    const step = advance(date, rule, date > today ? date : today);
    if (!step) break;
    out.push({ occ: step.date, fires: taggedFireTimes(shifted(fields, step.date)) });
    if (step.date > limit) break;
    date = step.date;
    rule = step.repeat;
  }
  return out;
}

/**
 * The latest reminder seen of each task (reminderSeen records: tapped, swiped away, Done or
 * Snooze on some device), as ms by task ID: reminders due up to it don't show again.
 */
export function remindersSeen(records: Iterable<LocalRecord>): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type === 'reminderSeen' && p.fields.at > (out.get(p.fields.item) ?? -1))
      out.set(p.fields.item, p.fields.at);
  }
  return out;
}

const META_REMINDER_KEY = 'reminderKey2';
/** The one from before (todo's labels, legacy-labels.ts); held `reminderKey`'s name then */
const META_OLD_REMINDER_KEY = 'reminderKey';

/**
 * Keeps the reminder key on the device, so the service worker can match a push to its task
 * while the app is locked or offline. No weaker than the records: those are stored decrypted
 * next to it, and the key only links the server's tokens to them. `oldKey`: the one from before,
 * for what was sent with its tokens (findReminder).
 */
export async function rememberReminderKey(
  storage: StorageAdapter,
  key: Uint8Array,
  oldKey?: Uint8Array,
) {
  for (const [meta, k] of [
    [META_REMINDER_KEY, key],
    [META_OLD_REMINDER_KEY, oldKey],
  ] as const) {
    if (!k) continue;
    const value = await toBase64(k);
    if ((await storage.getMeta(meta)) !== value) await storage.setMeta(meta, value);
  }
}

/** The reminder key this device kept, if it was unlocked since it got a build with its labels. */
export async function storedReminderKey(storage: StorageAdapter): Promise<Uint8Array | null> {
  const value = await storage.getMeta(META_REMINDER_KEY);
  return value ? fromBase64(value) : null;
}

/** The one from before this device kept (todo's labels), for findReminder's `oldKey`. */
export async function storedOldReminderKey(storage: StorageAdapter): Promise<Uint8Array | null> {
  const value = await storage.getMeta(META_OLD_REMINDER_KEY);
  return value ? fromBase64(value) : null;
}
