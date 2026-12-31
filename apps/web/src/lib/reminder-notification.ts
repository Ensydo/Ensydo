import {
  askedAt,
  dayProgress,
  fireTimes,
  inboxIdOf,
  isEventReminder,
  isStreakReminder,
  streakSettingOf,
  storedSpaces,
  taggedFireTimes,
  type LocalRecord,
  NUDGE_ITEM,
  type EventReminder,
  type ItemFields,
  type Payload,
  type ResolvedHabit,
  type ReminderPush,
  type StorageAdapter,
  type StreakSetting,
  type WeekStart,
} from '@ensydo/kernel';
import { localDate } from './dates';
import { m } from './i18n';
import { plainTitle } from './links';
import {
  askedLine,
  atOccurrence,
  eventLine,
  fireSource,
  isStreakTime,
  laterReminder,
  routineLineAlone,
  taskLine,
  withList,
} from './reminder-text';
import type { DexieStorage } from './storage';

/**
 * A reminder as a browser notification, the same from the service worker (Web Push) and from an
 * open tab (tab-reminders.ts), which fires it even without push (Brave, a dead subscription).
 * Whichever is first claims it, so it shows once per device.
 */

export const SNOOZE_MINUTES = 15;
/** What a reminder that keeps asking is put off by: it's back soon enough by itself */
export const LATER_MINUTES = 60;

const SHOWN = 'remindersShown';
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Marks a reminder as shown on this device; false if it was already (by the service worker or
 * another tab). One IndexedDB transaction, so two at once can't both win. Kept sealed with the
 * local key like the other meta values (storage.updateMeta): it names tasks.
 */
export async function claimReminder(
  storage: DexieStorage,
  itemId: string,
  fireAt: string,
  now = Date.now(),
): Promise<boolean> {
  const key = `${itemId}@${Date.parse(fireAt)}`;
  let won = false;
  await storage.updateMeta(SHOWN, (value) => {
    won = false;
    let shown: Record<string, number> = {};
    try {
      shown = value ? (JSON.parse(value) as Record<string, number>) : {};
    } catch {
      // start over
    }
    if (shown[key]) return undefined;
    const keep: Record<string, number> = { [key]: now };
    for (const [k, at] of Object.entries(shown)) if (now - at < KEEP_MS) keep[k] = at;
    won = true;
    return JSON.stringify(keep);
  });
  return won;
}

/**
 * What a routine's reminder needs to tell its streak reminder (core's streak-reminder.ts): the
 * user's setting from the records, and their first weekday (the settings' when `weekStart` isn't
 * given: Sunday or else Monday; "auto" can't follow the locale in the service worker).
 */
export function streakContext(
  records: Iterable<LocalRecord>,
  weekStart?: WeekStart,
): { setting: StreakSetting; weekStart: WeekStart } {
  let first: WeekStart = 1;
  for (const r of records)
    if (r.payload?.type === 'settings') {
      if (r.payload.fields.weekStart === 'sun') first = 0;
      return { setting: streakSettingOf(r.payload.fields), weekStart: weekStart ?? first };
    }
  return { setting: streakSettingOf(null), weekStart: weekStart ?? first };
}

/** Today's check-ins of a habit (the user's track) and its goal for a day */
export function habitToday(h: ResolvedHabit) {
  const today = localDate();
  const day = h.data.checkins[today];
  return {
    count: day?.count ?? 0,
    target: dayProgress(h.data, today).need,
    skipped: !!day?.skipped,
  };
}

/**
 * What a reminder shows: its task's title and why it shows ("At 19:30 · Work", reminder-text.ts)
 * with Done and Snooze (or In an hour, for one that keeps asking), a routine's name and where its day stands with Done; null if there's
 * nothing to remind of any more (done, deleted, habit met today). Without the task here yet: a
 * plain "Reminder".
 */
export function reminderNotification(
  msg: ReminderPush,
  payload: Payload | null | undefined,
  /** The habit, with its check-ins, when `payload` is one */
  habit?: ResolvedHabit | null,
  /** The task's list's name, said at the end of its line (a browser has no header for it) */
  list?: string | null,
  /** The user's streak reminder setting and first weekday, for a routine's reminder */
  streak?: { setting: StreakSetting; weekStart: WeekStart },
): { title: string; options: NotificationOptions } | null {
  const base = {
    tag: msg.itemId,
    data: msg,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    timestamp: Date.parse(msg.fireAt),
    requireInteraction: true,
  };
  if (payload?.type === 'habit') {
    const f = payload.fields;
    const { count, target, skipped } = habit
      ? habitToday(habit)
      : { count: 0, target: 1, skipped: false };
    // Done (or skipped) since the schedule was made; or left (an Each-of-us habit).
    if (count >= target || skipped || habit?.takesPart === false) return null;
    // At none of its own times: the streak reminder's, worked out again now (the schedule
    // guessed the routine would be kept until today, and a week may be met on another device).
    const at = new Date(msg.fireAt);
    const own = !habit || !isStreakTime(habit.reminders, at);
    const isStreak =
      !!habit &&
      !!streak &&
      isStreakReminder(habit, at, streak.setting, localDate(), streak.weekStart);
    if (!own && streak && !isStreak) return null;
    return {
      title: f.name || m.notif_untitled(),
      options: {
        ...base,
        data: { ...msg, routine: f.name || m.notif_untitled() },
        body: routineLineAlone({
          count,
          target,
          later: laterReminder(habit?.reminders ?? [], new Date(msg.fireAt)),
          streak: isStreak,
        }),
        actions: [{ action: 'done', title: m.notif_done() }],
      } as NotificationOptions,
    };
  }
  const fields = payload?.type === 'item' ? payload.fields : null;
  // Done or deleted since the schedule was made: nothing to remind of.
  if (fields && (fields.completedAt || fields.deletedAt)) return null;
  const at = new Date(msg.fireAt);
  const of = fields ? atOccurrence(fields, at) : null;
  const asks = !!fields?.askEvery;
  // Put off, or the repeating task done, since the schedule was made: it doesn't ask again.
  if (asks && (askedLater(fields, at) || !stillCurrent(fields, msg.fireAt))) return null;
  const asked = asks ? askedAt(fields, +at) : null;
  // Moved since: it asks at other times now.
  if (asks && !asked && !ownTime(fields, at)) return null;
  // It has asked again since (the computer slept, and all of them arrive at once): only the
  // newest shows.
  if (asked?.next && +asked.next <= Date.now()) return null;
  const line = !of
    ? null
    : asked && asked.times > 1
      ? askedLine(asked, at)
      : taskLine(of, fireSource(of, at), at);
  return {
    title: fields ? plainTitle(fields.title) || m.notif_untitled() : m.notif_reminder(),
    options: {
      ...base,
      // (Each time it asks again it's to be heard, though it takes the last one's place.)
      ...(asks ? { renotify: true } : {}),
      body: line === null ? m.notif_open() : withList(line, list),
      actions: fields
        ? [
            { action: 'done', title: m.notif_done() },
            asks
              ? { action: 'later', title: m.notif_in_an_hour() }
              : { action: 'snooze', title: m.notif_snooze({ minutes: SNOOZE_MINUTES }) },
          ]
        : [],
    } as NotificationOptions,
  };
}

/** Whether a task was put off past `at`, and none of its own reminders is then: a repeat it ended */
function askedLater(fields: ItemFields, at: Date): boolean {
  if (!fields.snoozedUntil || Date.parse(fields.snoozedUntil) <= +at) return false;
  return !ownTime(fields, at);
}

/** Whether one of a task's own reminders is at `at` */
const ownTime = (fields: ItemFields, at: Date) =>
  taggedFireTimes(fields).some((t) => Math.abs(+t.at - +at) < 60_000);

/** Whether a reminder at `at` asks again for one before it (`askEvery`) */
export const asksAgain = (fields: ItemFields, at: Date) =>
  !!fields.askEvery && (askedAt(fields, +at)?.times ?? 0) > 1;

/** Whether a reminder is an external calendar event's (core's event-reminders.ts) */
export const isEvent = (msg: { itemId?: string } | null | undefined) =>
  isEventReminder(msg?.itemId);

/**
 * An event's reminder (Rv6Ratd8): its title, when and where, the calendar's name at the end; no
 * buttons (it's read-only), a tap opens the calendar. Without the event on this device (it hasn't
 * fetched the calendar): a plain "Reminder".
 */
export function eventNotification(
  msg: ReminderPush,
  event: EventReminder | undefined,
): { title: string; options: NotificationOptions } {
  return {
    title: event ? event.title || m.notif_untitled() : m.notif_reminder(),
    options: {
      tag: msg.itemId,
      data: msg,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      timestamp: Date.parse(msg.fireAt),
      body: event
        ? withList(eventLine(event, new Date(msg.fireAt)), event.calendar)
        : m.notif_open(),
      actions: [],
    } as NotificationOptions,
  };
}

/** The event a reminder is for, among this device's (by its ID and time) */
export const eventFor = (events: readonly EventReminder[], msg: ReminderPush) =>
  events.find((e) => e.id === msg.itemId && e.at === Date.parse(msg.fireAt)) ??
  events.find((e) => e.id === msg.itemId);

/** Whether a reminder is the daily overdue nudge's (core's nudge.ts), not a task's or a routine's */
export const isNudge = (msg: { itemId?: string } | null | undefined) => msg?.itemId === NUDGE_ITEM;

/** A list record's name as the app shows it (the Inbox in this device's language) */
export async function listName(
  storage: StorageAdapter,
  id: string,
  payload: Payload | null | undefined,
): Promise<string | null> {
  if (payload?.type !== 'list') return null;
  const inbox = inboxIdOf(await storage.listRecords(), await storedSpaces(storage)) === id;
  return inbox ? m.list_inbox() : payload.fields.name || null;
}

type Shown = { title: string; options: NotificationOptions };
/** A routine of a joint notice: marked seen on its own when the notice is tapped or swiped away */
export interface RoutineMember {
  itemId: string;
  fireAt: string;
}
/** A routine's reminder on screen: its push, and its name; a joint one's names and routines */
export type RoutineData = ReminderPush & {
  routine?: string;
  routines?: string[];
  members?: RoutineMember[];
};

const minuteOf = (fireAt: string) => Math.floor(Date.parse(fireAt) / 60_000);

/**
 * Several routines due in the same minute show as one ("3 routines to do", their names as lines;
 * yS5JGtyB): a routine's reminder joins those of that minute already on screen (one by one, or
 * already joined), which `close` lists. A joint one has no Done (which one?) and opens the app.
 */
export function joinRoutines(
  shown: Shown,
  onScreen: readonly { data: unknown; close(): void }[],
): { shown: Shown; close: { close(): void }[] } {
  const own = shown.options.data as RoutineData;
  if (!own?.routine) return { shown, close: [] };
  const close: { close(): void }[] = [];
  const names: string[] = [];
  const members: RoutineMember[] = [];
  for (const n of onScreen) {
    const d = n.data as RoutineData | null;
    if (
      d?.type !== 'reminder' ||
      d.userId !== own.userId ||
      minuteOf(d.fireAt) !== minuteOf(own.fireAt)
    )
      continue;
    if (d.routines) {
      names.push(...d.routines);
      members.push(...(d.members ?? []));
    } else if (d.routine && d.itemId !== own.itemId) {
      names.push(d.routine);
      members.push({ itemId: d.itemId, fireAt: d.fireAt });
    } else continue;
    close.push(n);
  }
  if (!names.length) return { shown, close: [] };
  names.push(own.routine);
  members.push({ itemId: own.itemId, fireAt: own.fireAt });
  const data: RoutineData = {
    ...own,
    spaceId: '',
    itemId: '',
    routine: undefined,
    routines: names,
    members,
  };
  return {
    shown: {
      title: m.notif_routines({ count: names.length }),
      options: {
        ...shown.options,
        tag: `routines@${minuteOf(own.fireAt)}`,
        body: names.join('\n'),
        data,
        actions: [],
      } as NotificationOptions,
    },
    close,
  };
}

/**
 * Whether a reminder's Done still belongs to the task's current occurrence: a repeating task
 * that moved on since (done on another device) isn't moved on once more, which would skip an
 * occurrence. Its reminders all being later than this one means it moved on.
 */
export function stillCurrent(fields: Parameters<typeof fireTimes>[0], fireAt: string): boolean {
  if (!fields.repeat) return true;
  const times = fireTimes(fields);
  return !times.length || +times[0]! <= Date.parse(fireAt) + 60_000;
}
