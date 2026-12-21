import { parseColor, STRENGTH } from '../colors';
import { compareDue, dueLabel, localDate, timeLabel } from '../dates';
import { weekStartsOn } from '../format.svelte';
import { getLocale, m } from '../i18n';
import { plainTitle, titleParts } from '../links';
import { notePreview } from '../notes';
import {
  countdownTo,
  eventLine,
  fireSource,
  forOccurrence,
  laterReminder,
  routineLine,
  taskLine,
} from '../reminder-text';
import { inkHex } from '../tints';
import {
  areaGroups,
  DEFAULT_AREA,
  itemReminds,
  NUDGE_ITEM,
  nudges,
  type EventReminder,
  listLabels,
  SHARED_WITH_YOU,
  type AreaList,
  type SpaceInfo,
  watchedLists,
  dayProgress,
  habitTaggedTimes,
  streakSetting,
  resolveHabits,
  type ResolvedHabit,
  occurrences,
  remindersSeen,
  remindsEveryOccurrence,
  type Due,
  type LocalRecord,
  checklistItems,
} from '@ensydo/kernel';

/**
 * The snapshot for the Android app's native parts (Store.kt): what they show without the
 * WebView. Plaintext titles, kept in app-private storage on the phone, like what the
 * notifications show anyway; it never leaves the device.
 */
export interface Snapshot {
  v: 1;
  locale: string;
  /**
   * Upcoming reminders, and those of the last 12 h (native code shows each once), for the next
   * HORIZON_DAYS: a repeating task's next occurrences too, so they fire after a Done outside the
   * app even if no background run follows for a while.
   */
  reminders: SnapshotReminder[];
  /** Today's and overdue tasks, for the widget (`occ` as in reminders: what a tick is for). */
  today: {
    id: string;
    title: string;
    due: string;
    late: boolean;
    priority: number;
    occ: string;
    /** The watch's task details: the description's start as plain text (cut, with "…") */
    notes?: string;
    /** …and the checklist's first lines (open ones first, as the app shows it) */
    checklist?: { text: string; done: boolean }[];
    /** …with how many lines it has and how many are checked */
    checklistCount?: { done: number; total: number };
  }[];
  /**
   * The next UPCOMING_DAYS after today, for the watch (Wear OS, through the phone): open tasks
   * whose start date or deadline (whichever comes first) falls on one of them, in date order.
   * `date` ("YYYY-MM-DD") groups them by day; `due` is the time ("" without one).
   */
  upcoming: (Snapshot['today'][number] & { date: string })[];
  /**
   * The Inbox's open tasks (not its subtasks), in its order, for the watch's Inbox page. Older
   * snapshots don't have it.
   */
  inbox?: Snapshot['today'];
  /**
   * Open lists for quick add, the Inbox first, then each area's lists in the sidebar's order;
   * never an area (it holds no tasks). `area`: the name of the area it's in, where the app shows
   * that (more than one area), so lists of the same name can be told apart ("Personal ›
   * Groceries"); the browser extension's popup shows it.
   */
  lists: { id: string; name: string; inbox: boolean; area?: string }[];
  /**
   * The browser extension's: open tasks whose title links to a page, by its link, so the popup
   * says a page is saved already instead of saving it twice.
   */
  links?: Record<string, string>;
}

export interface SnapshotReminder {
  id: string;
  /** The instant, in this device's zone. */
  at: number;
  /** Its wall-clock time ("YYYY-MM-DDTHH:mm"), which native code uses after a zone change. */
  local: string;
  /** Due dates are floating; a snooze isn't. */
  floating: boolean;
  title: string;
  body: string;
  habit: boolean;
  /**
   * Which occurrence it belongs to: a task's start date ("" without one), a habit's day. Native
   * code shows only a task's first occurrence not done outside the app yet (Reminders.kt).
   */
  occ: string;
  /** A habit's check-ins still to go that day (a Done outside the app counts one) */
  left?: number;
  /**
   * An on-schedule repeat: each occurrence reminds even while an earlier one is open, so native
   * code shows every occurrence not done here, not just the first.
   */
  every?: boolean;
  /** The header's sub-text: the task's list, "Routine" (yS5JGtyB) */
  sub?: string;
  /** A task's line once snoozed from the notification ("Snoozed, was at 19:30") */
  snoozed?: string;
  /** A reminder before its task's time counts down to it: that time's wall clock ("YYYY-MM-DDTHH:mm") */
  until?: string;
  /** The accent (small icon, buttons): the list's or the routine's colour, "#rrggbb" for a light and a dark shade */
  color?: { light: string; dark: string };
  /** Expanded: the task's notes (first lines) or its checklist's progress ("2 of 5 checked") */
  notes?: string;
  /** A routine's goal for the day when more than once (its segments; `left` of them still to go) */
  target?: number;
  /**
   * The daily overdue nudge (id NUDGE_ITEM, `occ` its day): no Done or Snooze, a tap opens
   * Today (Reminders.kt).
   */
  nudge?: boolean;
  /** Without buttons, a tap opens the app (Reminders.kt's test reminder; the nudge's for older APKs) */
  test?: boolean;
}

/** A reminder on screen: its task, and which occurrence (missing on ones from an older version) */
export interface Displayed {
  id: string;
  occ?: string;
  /** When it was due (ms); older APKs lack it */
  at?: number;
}

const LOOK_BACK_MS = 12 * 60 * 60 * 1000;
/** How far ahead the snapshot's reminders go (the background run renews it every 15 minutes). */
export const HORIZON_DAYS = 35;
const MAX_REMINDERS = 1000;
/** A repeating task's occurrences in the snapshot, at most (a daily one over the horizon) */
const MAX_OCCURRENCES = HORIZON_DAYS + 2;
const MAX_TODAY = 60;
/** Days after today in `upcoming`, and how many tasks it carries at most */
export const UPCOMING_DAYS = 7;
const MAX_UPCOMING = 100;
const MAX_INBOX = 60;
/** The watch's task details: the description's first characters, the checklist's first lines */
export const DETAIL_NOTES = 200;
export const DETAIL_CHECKLIST = 4;

/** A task's description and checklist, shortened, for the watch's details (none: nothing) */
function details(f: {
  body?: string;
  checklistMode?: boolean;
  checklist?: Parameters<typeof checklistItems>[0];
}) {
  const out: Pick<Snapshot['today'][number], 'notes' | 'checklist' | 'checklistCount'> = {};
  const text = notePreview(f.body ?? '', 6).join(' ');
  if (text)
    out.notes = text.length > DETAIL_NOTES ? `${text.slice(0, DETAIL_NOTES).trimEnd()}…` : text;
  const lines = f.checklistMode ? checklistItems(f.checklist).filter((l) => l.text.trim()) : [];
  if (lines.length) {
    out.checklist = lines
      .slice(0, DETAIL_CHECKLIST)
      .map((l) => ({ text: plainTitle(l.text).slice(0, 100), done: !!l.done }));
    out.checklistCount = { done: lines.filter((l) => l.done).length, total: lines.length };
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A notification's accent for a stored colour: its ink tone, which reads on either shade */
function accent(color: string | null | undefined): SnapshotReminder['color'] {
  const t = parseColor(color);
  if (!t || t.strength === 'gray') return undefined;
  const share = STRENGTH[t.strength];
  return { light: inkHex(t.hue, 'light', share), dark: inkHex(t.hue, 'dark', share) };
}

/** The expanded text of a task's reminder: its notes' first lines, else its checklist's progress */
function expanded(f: Parameters<typeof details>[0]): string | undefined {
  const d = details(f);
  if (d.notes) return d.notes;
  if (d.checklistCount)
    return m.notif_checked({ done: d.checklistCount.done, total: d.checklistCount.total });
  return undefined;
}
const wallClock = (d: Date) => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function buildSnapshot(
  records: LocalRecord[],
  {
    reminders = true,
    links = false,
    now = Date.now(),
    spaces = [],
    nudgeText,
    events = [],
  }: {
    reminders?: boolean;
    links?: boolean;
    now?: number;
    /** The last sync's lists (roles, members): which lists are the user's own, which shared */
    spaces?: SpaceInfo[];
    /**
     * The overdue nudge's text (nudge-text.ts, loaded only when a snapshot is written, not at
     * the app's start); without it, no nudges
     */
    nudgeText?: typeof import('../nudge-text').nudgeText;
    /** This device's external calendar event reminders (core's event-reminders.ts, Rv6Ratd8) */
    events?: readonly EventReminder[];
  } = {},
): Snapshot {
  const closed = new Set<string>();
  /** Lists in the trash: no reminders (an archived list's still fire, as on the server) */
  const trashed = new Set<string>();
  const open: (AreaList & { sharedParent: string | null })[] = [];
  const listColors = new Map<string, string | null | undefined>();
  /** Where this user put each list (placements; of several, the largest record ID counts) */
  const placed = new Map<string, { id: string; parent: string | null }>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type === 'placement') {
      const had = placed.get(p.fields.list);
      if (!had || r.id > had.id)
        placed.set(p.fields.list, { id: r.id, parent: p.fields.parent ?? null });
      continue;
    }
    if (p?.type !== 'list' || r.id !== r.spaceId) continue;
    const f = p.fields;
    // A list made for a routine is never offered as a list (its tasks: none)
    if (f.forRoutine) continue;
    if (f.deletedAt) trashed.add(r.id);
    if (f.deletedAt || f.archivedAt) {
      closed.add(r.id);
      continue;
    }
    listColors.set(r.id, f.color);
    open.push({
      id: r.id,
      name: f.inbox ? m.list_inbox() : f.name,
      inbox: !!f.inbox,
      order: f.order,
      parent: null,
      sharedParent: f.parent ?? null,
      kind: f.kind ?? 'list',
      archivedAt: null,
      deletedAt: null,
    });
  }
  // In its area as the app shows it (core's view): the shared parent, else the user's placement.
  const there = (id: string | null, self: string) =>
    !!id && id !== self && open.some((l) => l.id === id);
  for (const l of open) {
    const mine = placed.get(l.id)?.parent ?? null;
    l.parent = there(l.sharedParent, l.id) ? l.sharedParent : there(mine, l.id) ? mine : null;
  }
  const space = (id: string) => spaces.find((s) => s.id === id);
  const groups = areaGroups(
    open,
    (id) => (space(id)?.role ?? 'owner') === 'owner',
    (id) => (space(id)?.members ?? 1) > 1,
  );
  const labels = listLabels(groups);
  const areaName = (key: string | null | undefined) =>
    !key
      ? undefined
      : key === SHARED_WITH_YOU
        ? m.area_shared_with_you()
        : key === DEFAULT_AREA
          ? m.area_default()
          : key;
  const lists: Snapshot['lists'] = [
    ...open.filter((l) => l.inbox).map((l) => ({ id: l.id, name: l.name, inbox: true })),
    ...groups.flatMap((g) =>
      g.lists.map(({ list, name }) => {
        const area = areaName(labels.get(list.id)?.area);
        return { id: list.id, name, inbox: false, ...(area ? { area } : {}) };
      }),
    ),
  ];

  /** Each open list's name and accent, for its tasks' reminders */
  const listInfo = new Map<string, { name: string; color: SnapshotReminder['color'] }>();
  for (const l of open) listInfo.set(l.id, { name: l.name, color: accent(listColors.get(l.id)) });

  const out: SnapshotReminder[] = [];
  if (reminders) {
    const from = now - LOOK_BACK_MS;
    const until = new Date(now + HORIZON_DAYS * 24 * 60 * 60 * 1000);
    const streak = streakSetting(records);
    for (const h of resolveHabits(records).values()) {
      if (h.listId && trashed.has(h.listId)) continue;
      // The day's goal in taps (the notification's Done adds a step, checkInOnce): a plain count
      // is its times, an amount (20 pages a 5) its steps (4hmBGNL8).
      const step = Math.max(1, h.routine.amount.step);
      for (const { at, source } of habitTaggedTimes(
        h,
        new Date(from),
        weekStartsOn(),
        HORIZON_DAYS + 1,
        streak,
        // The streak as of now, not of the look-back's earlier day (yesterday until noon).
        localDate(new Date(now)),
      )) {
        const day = localDate(at);
        const target = Math.ceil(dayProgress(h.data, day).need / step);
        const count = Math.floor((h.data.checkins[day]?.count ?? 0) / step);
        const color = accent(h.fields.color);
        out.push({
          id: h.id,
          at: +at,
          local: wallClock(at),
          floating: true,
          title: h.fields.name || m.notif_untitled(),
          body: routineLine({
            count,
            target,
            later: laterReminder(h.reminders, at),
            streak: source === 'streak',
          }),
          habit: true,
          occ: day,
          left: Math.max(1, target - count),
          sub: m.reminders_habit(),
          ...(color ? { color } : {}),
          ...(target > 1 ? { target } : {}),
        });
      }
    }
    for (const r of records) {
      const p = r.payload;
      if (p?.type !== 'item' || trashed.has(r.spaceId)) continue;
      const f = p.fields;
      // Only what reminds (most repeating tasks don't): no occurrences to work out otherwise.
      if (!itemReminds(f)) continue;
      const title = plainTitle(f.title ?? '') || m.notif_untitled();
      const every = remindsEveryOccurrence(f);
      const list = listInfo.get(r.spaceId);
      const notes = expanded(f);
      // A daily task over the whole horizon: it reminds whether or not the last one was done.
      for (const o of occurrences(f, new Date(now), until, MAX_OCCURRENCES)) {
        for (const at of o.times) {
          if (+at <= from) continue;
          const of = forOccurrence(f, o.occ);
          const source = fireSource(of, at);
          const countTo = countdownTo(of, source, at);
          out.push({
            id: r.id,
            at: +at,
            local: wallClock(at),
            floating: !(f.snoozedUntil && +new Date(f.snoozedUntil) === +at),
            title,
            body: taskLine(of, source, at),
            habit: false,
            occ: o.occ,
            ...(every ? { every } : {}),
            ...(list ? { sub: list.name } : {}),
            snoozed: taskLine(of, 'snooze', at),
            ...(countTo ? { until: wallClock(countTo) } : {}),
            ...(list?.color ? { color: list.color } : {}),
            ...(notes ? { notes } : {}),
          });
        }
      }
    }
    // The daily overdue nudge (core's nudge.ts): each morning's text as the records are now; the
    // background run writes the snapshot again every 15 minutes, so it's never far behind.
    for (const n of nudgeText
      ? nudges(records, from, weekStartsOn(), HORIZON_DAYS + 1, undefined, watchedLists(spaces))
      : []) {
      const text = nudgeText!(n.overdue);
      if (!text) continue;
      out.push({
        id: NUDGE_ITEM,
        at: +n.at,
        local: wallClock(n.at),
        floating: true,
        title: text.title,
        body: text.body,
        habit: false,
        occ: n.date,
        // Older APKs show a test reminder without buttons (a tap opens the app), as it should
        test: true,
        nudge: true,
      });
    }
    // External calendars' events (Rv6Ratd8): no Done or Snooze, a tap opens the app (`test`)
    for (const e of events) {
      if (e.at <= from || e.at > +until) continue;
      const at = new Date(e.at);
      out.push({
        id: e.id,
        at: e.at,
        local: wallClock(at),
        // All-day ones at 9:00 wherever the phone is, like a dated task's
        floating: e.allDay,
        title: e.title || m.notif_untitled(),
        body: eventLine(e, at),
        habit: false,
        occ: e.allDay ? (e.start as string) : localDate(new Date(e.start as number)),
        sub: e.calendar,
        test: true,
      });
    }
    out.sort((a, b) => a.at - b.at);
    out.splice(MAX_REMINDERS);
  }

  const linked: Record<string, string> = {};
  if (links)
    for (const r of records) {
      const p = r.payload;
      if (p?.type !== 'item' || closed.has(r.spaceId)) continue;
      const f = p.fields;
      if (f.completedAt || f.deletedAt) continue;
      const href = titleParts(f.title ?? '').find((t) => t.href)?.href;
      if (href) linked[href] = r.id;
    }

  const today = localDate(new Date(now));
  const inboxId = open.find((l) => l.inbox)?.id;
  const inInbox: (Snapshot['today'][number] & {
    order: string;
    parent: string | null;
    section: string | null;
  })[] = [];
  /** The Inbox's sections (not deleted): their order, as the list shows them */
  const sectionOrder = new Map<string, string>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type === 'section' && r.spaceId === inboxId && !p.fields.deletedAt)
      sectionOrder.set(r.id, p.fields.order);
  }
  const nowDate = new Date(now);
  const lastUpcoming = localDate(
    new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + UPCOMING_DAYS),
  );
  const rows: (Snapshot['today'][number] & { when: Due; order: string })[] = [];
  const later: (Snapshot['upcoming'][number] & { when: Due; order: string })[] = [];
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'item' || closed.has(r.spaceId)) continue;
    const f = p.fields;
    if ((f.kind ?? 'task') !== 'task' || f.completedAt || f.deletedAt) continue;
    const first = [f.start, f.deadline].filter((d): d is Due => !!d).sort(compareDue)[0];
    if (r.spaceId === inboxId)
      inInbox.push({
        id: r.id,
        title: plainTitle(f.title ?? ''),
        due: first ? dueLabel(first, today) : '',
        late: !!first && first.date < today,
        priority: f.priority ?? 0,
        occ: f.start?.date ?? '',
        ...details(f),
        order: f.order ?? '',
        parent: f.parent ?? null,
        section: f.section && sectionOrder.has(f.section) ? f.section : null,
      });
    if (f.someday) continue;
    // Whichever comes first of the start date and the deadline: today or before is Today's,
    // in the next UPCOMING_DAYS upcoming.
    if (first && first.date > today && first.date <= lastUpcoming) {
      later.push({
        id: r.id,
        title: plainTitle(f.title ?? ''),
        due: first.time ? timeLabel(first.time) : '',
        late: false,
        priority: f.priority ?? 0,
        occ: f.start?.date ?? '',
        ...details(f),
        date: first.date,
        when: first,
        order: f.order ?? '',
      });
      continue;
    }
    const when = first && first.date <= today ? first : undefined;
    if (!when) continue;
    const late = when.date < today;
    rows.push({
      id: r.id,
      title: plainTitle(f.title ?? ''),
      due: late ? dueLabel(when, today) : when.time ? timeLabel(when.time) : '',
      late,
      priority: f.priority ?? 0,
      occ: f.start?.date ?? '',
      ...details(f),
      when,
      order: f.order ?? '',
    });
  }
  const byWhen = (a: { when: Due; priority: number; order: string }, b: typeof a) =>
    compareDue(a.when, b.when) || b.priority - a.priority || (a.order < b.order ? -1 : 1);
  rows.sort(byWhen);
  later.sort(byWhen);

  return {
    v: 1,
    locale: getLocale(),
    reminders: out,
    today: rows.slice(0, MAX_TODAY).map(({ when: _w, order: _o, ...row }) => row),
    upcoming: later.slice(0, MAX_UPCOMING).map(({ when: _w, order: _o, ...row }) => row),
    inbox: inboxRows(inInbox, sectionOrder),
    lists,
    ...(links ? { links: linked } : {}),
  };
}

/**
 * The Inbox as its list shows it (core's view): top-level tasks (a subtask whose parent isn't an
 * open task of the Inbox shows at the top level, as there), those without a section first, then
 * each section's by its order; within them by order, then ID.
 */
function inboxRows<
  T extends Snapshot['today'][number] & {
    order: string;
    parent: string | null;
    section: string | null;
  },
>(rows: T[], sectionOrder: Map<string, string>): Snapshot['today'] {
  const ids = new Set(rows.map((r) => r.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  // A parent counts when it's there and not, through its own parents, this task again.
  const nested = (r: T) => {
    if (!r.parent || !ids.has(r.parent)) return false;
    const seen = new Set([r.id]);
    for (let p: string | null = r.parent; p && ids.has(p); p = byId.get(p)!.parent) {
      if (seen.has(p)) return false;
      seen.add(p);
    }
    return true;
  };
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const key = (r: T) => (r.section ? (sectionOrder.get(r.section) ?? '') : '');
  return rows
    .filter((r) => !nested(r))
    .sort(
      (a, b) =>
        Number(!!a.section) - Number(!!b.section) ||
        cmp(key(a), key(b)) ||
        cmp(a.order, b.order) ||
        cmp(a.id, b.id),
    )
    .slice(0, MAX_INBOX)
    .map(({ order: _o, parent: _p, section: _s, ...row }) => row);
}

/**
 * Of the reminders on screen, those whose task was done, moved on to its next occurrence or
 * deleted elsewhere (or whose habit is done for that day): they go.
 */
export function finished(records: LocalRecord[], displayed: Displayed[]): string[] {
  if (!displayed.length) return [];
  const byId = new Map(records.map((r) => [r.id, r]));
  const seen = remindersSeen(records);
  let habits: Map<string, ResolvedHabit> | undefined;
  return displayed
    .filter(({ id, occ, at }) => {
      // Seen on another device (tapped, swiped away, Done or Snooze there).
      if (at !== undefined && (seen.get(id) ?? -1) >= at) return true;
      const p = byId.get(id)?.payload;
      if (!p) return false; // not here yet: keep it
      if (p.type === 'item') {
        const f = p.fields;
        if (f.completedAt || f.deletedAt || occ === undefined)
          return !!(f.completedAt || f.deletedAt);
        const due = f.start?.date ?? '';
        // A repeating task done elsewhere is past this occurrence now (while it's open, the
        // reminders of its later ones show too); a one-off moved to another date.
        return f.repeat ? due > occ : due !== occ;
      }
      if (p.type === 'habit') {
        const h = (habits ??= resolveHabits(records)).get(id);
        if (!h) return true;
        const day = occ || localDate();
        return dayProgress(h.data, day).fraction >= 1;
      }
      return false;
    })
    .map((d) => d.id);
}
