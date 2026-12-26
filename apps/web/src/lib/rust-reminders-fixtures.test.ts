import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import {
  addDays,
  checklistItems,
  dayProgress,
  follows,
  MAX_REMINDERS,
  formatHlc,
  nudges as overdueNudges,
  localDate,
  PAYLOAD_SCHEMA,
  project,
  REMINDER_HORIZON_DAYS,
  reminderTimeline,
  resolveHabits,
  type ItemFields,
  type LocalRecord,
  type ReminderSource,
  type TimelineEntry,
} from '@ensydo/kernel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ALL_DAY_REMINDERS, eveningReminders, TIMED_REMINDERS } from './dates';
import { plainTitle } from './links';
import { notePreview } from './notes';
import { reminderNote } from './reminder-rows';
import { countdownTo, forOccurrence, laterReminder, routineLine, taskLine } from './reminder-text';
import { COMING_DAYS, MISSED_DAYS } from './workspace/reminders.svelte';

// A row's line as facts (the core has the facts, the shells the words): each message says which
// it is and with what, a day which date and a time itself, so `reminderNote` below is the web's own.
vi.mock('./i18n', async (load) => ({
  ...(await load<typeof import('./i18n')>()),
  m: new Proxy(
    {},
    { get: (_, said) => (args?: Record<string, unknown>) => JSON.stringify({ said, ...args }) },
  ),
}));
vi.mock('./dates', async (load) => ({
  ...(await load<typeof import('./dates')>()),
  dayLabel: (date: string) => JSON.stringify({ date }),
  timeLabel: (time: string) => time,
}));

/**
 * Vectors for the Rust core's Reminders tool, the native app's alarms and the task card's details
 * (`crates/ensydo-core/src/screens/reminders.rs`, `alarms.rs` and `task.rs`, `tests/screens_reminders.rs`), in
 * Berlin at several moments. Runs the web's real `reminderTimeline` (over the view's
 * `reminderRecords`), `plainTitle`, `follows`, `eveningReminders` and the reminder presets; what
 * lives in Svelte (`Reminders`' `missed`, `seen`, `unseen` and `coming`; `reminderSubject`'s
 * facts; `menu-model.ts`'s `day` and `tone`; `state.svelte.ts`'s `taskSection`;
 * `ReminderPanel.svelte`'s `tonight`, `chips` and `full`) is followed below.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-reminders` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/reminders.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;
const ZONE = 'Europe/Berlin';
const ME = 'u1';
const DAY = 86_400_000;

/** A word of `when`/`onDay`/`dayWord` (as mocked above): its day, from the reminder's `own` day */
function dayOf(word: string, own: string): string {
  const w = JSON.parse(word) as { said?: string; date?: string };
  if (w.date) return w.date;
  const shift = { notif_day_today: 0, notif_day_tomorrow: 1, notif_day_yesterday: -1 }[w.said!];
  if (shift === undefined) throw new Error(word);
  return addDays(own, shift);
}
/** `when`'s and `onDay`'s "19:30", "tomorrow 19:30", "tomorrow": whether a day is said, which, the time */
function whenOf(text: string, own: string) {
  const [first, time] = text.split(' ');
  if (/^\d\d:\d\d$/.test(first!)) return { dated: false, date: own, time: first };
  return { dated: true, date: dayOf(first!, own), time: time ?? null };
}
/** The facts of a row's line, `reminderNote`'s messages as the core's `Note` (`said`) names them */
function noteFacts(line: string, e: TimelineEntry, inView: boolean) {
  const own = localDate(e.at);
  if (!inView) return { said: 'source', source: e.source };
  if (!line) return { said: 'nothing' };
  const { said, ...a } = JSON.parse(line) as Record<string, string>;
  switch (said) {
    case 'notif_overdue':
      return { said: 'overdue', ...whenOf(a.when!, own) };
    case 'notif_deadline':
      return { said: 'deadline', ...whenOf(a.when!, own) };
    case 'reminders_snoozed':
      return { said: 'snoozed' };
    case 'notif_snoozed_at':
      return { said: 'snoozedAt', dated: false, date: own, time: a.time };
    case 'notif_snoozed_was':
      return { said: 'snoozedWas', ...whenOf(a.when!, own) };
    case 'notif_due':
      return { said: 'due', dated: true, date: dayOf(a.when!, own), time: null };
    case 'notif_at':
      return { said: 'at', dated: false, date: own, time: a.time };
    case 'notif_at_day':
      return { said: 'atDay', dated: true, date: dayOf(a.day!, own), time: a.time };
    case 'reminders_habit':
    case 'notif_routine_first':
      return { said: 'routine' };
    case 'reminders_streak':
    case 'notif_routine_streak':
      return { said: 'routineStreak' };
    case 'reminders_routine_open':
    case 'notif_routine_open':
      return { said: 'routineOpen' };
    case 'reminders_routine_goal':
    case 'notif_routine_goal':
      return { said: 'routineGoal', count: a.count, target: a.target };
  }
  throw new Error(line);
}
/** How far back the native app's alarms still show what fired (the Capacitor app's `LOOK_BACK_MS`) */
const LOOK_BACK = 12 * 3_600_000;
/** A Date's local wall-clock time, `YYYY-MM-DDTHH:mm` (`Reminders.kt`'s `wallClock`) */
const wallClock = (d: Date) =>
  `${localDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

const TODAY = '2026-12-15';
const day = (n: number) => addDays(TODAY, n);
const due = (n: number, time: string | null = null) => ({ date: day(n), time });

let seq = 0;
const T0 = Date.parse('2026-12-01T00:00:00Z');
const record = (id: string, spaceId: string, payload: Record<string, unknown>) => ({
  id,
  spaceId,
  payload: {
    schema: PAYLOAD_SCHEMA,
    t: formatHlc({ wall: T0 + 60_000 * ++seq, counter: 0, device: 'dev1' }),
    ...payload,
  },
});
/** A check-in, stamped as a log's days are */
const checkin = { t: formatHlc({ wall: T0, counter: 0, device: 'dev1' }), fields: { count: 1 } };
const task = (id: string, order: string, fields: Record<string, unknown> = {}, list = 'l') =>
  record(id, list, {
    type: 'item',
    fields: { kind: 'task', title: id, order, createdBy: 'u2', ...fields },
  });

const RECORDS = [
  record(ME, ME, {
    type: 'list',
    fields: { name: '', inbox: true, order: 'a', deletedAt: null },
  }),
  record('l', 'l', {
    type: 'list',
    fields: { name: 'Home', order: 'a0', deletedAt: null, icon: 'house', color: 'green' },
  }),
  record('gone', 'gone', {
    type: 'list',
    fields: { name: 'Gone', order: 'a1', deletedAt: '2026-12-10T00:00:00.000Z' },
  }),
  record('old', 'old', {
    type: 'list',
    fields: { name: 'Old', order: 'a2', deletedAt: null, archivedAt: '2026-12-01T00:00:00.000Z' },
  }),
  record('s3', 'old', { type: 'section', fields: { name: 'Three', order: 'a0' } }),
  task('archived list', 'a0', { start: due(1, '09:00'), reminders: [0], section: 's3' }, 'old'),
  record('walk', ME, {
    type: 'habit',
    fields: {
      name: 'Walk',
      icon: 'footprints',
      color: 'blue',
      goal: { per: 'day', count: 1 },
      order: 'a0',
      startDate: '2026-12-01',
    },
  }),
  record('walk-prefs', ME, {
    type: 'habitPrefs',
    fields: { habit: 'walk', reminders: ['08:00', '21:00'] },
  }),
  record('walk-log', ME, {
    type: 'habitLog',
    fields: {
      habit: 'walk',
      user: ME,
      year: 2026,
      days: Object.fromEntries([-5, -4, -3, -2, -1].map((n) => [day(n), checkin])),
    },
  }),
  record('read', ME, {
    type: 'habit',
    fields: { name: '', goal: { per: 'day', count: 1 }, order: 'a1', startDate: '2026-12-01' },
  }),
  record('read-prefs', ME, { type: 'habitPrefs', fields: { habit: 'read', reminders: ['07:00'] } }),
  record('read-log', ME, {
    type: 'habitLog',
    fields: { habit: 'read', user: ME, year: 2026, days: { [TODAY]: checkin } },
  }),
  record('s1', 'l', { type: 'section', fields: { name: 'One', order: 'a0' } }),
  record('s2', 'l', { type: 'section', fields: { name: 'Two', order: 'a1' } }),
  task('timed', 'a0', {
    start: due(0, '09:00'),
    reminders: [0, -15],
    section: 's1',
    body: '# Bring\n\n- the **keys**\n- [ ] the bag\n\n' + 'and more '.repeat(40),
  }),
  task('morning', 'a1', { start: due(0), reminders: [9 * 60, -DAY / 60_000 + 9 * 60] }),
  task('tomorrow', 'a2', {
    start: due(1, '08:00'),
    reminders: [-30],
    section: 's2',
    checklistMode: true,
    checklist: [
      { id: 'c1', text: 'one', done: true },
      { id: 'c2', text: 'two', done: false },
      { id: 'c3', text: ' ', done: false },
    ],
  }),
  task('deadline', 'a3', {
    deadline: due(2, '17:00'),
    deadlineReminders: [-60, -24 * 60],
    createdBy: ME,
  }),
  task('daily', 'a4', {
    title: 'Walk [the dog](https://dog.example)',
    start: due(-3, '07:30'),
    repeat: { freq: 'daily', interval: 1 },
    reminders: [0],
    assignee: ME,
  }),
  task('snoozed', 'a5', {
    start: due(-1, '10:00'),
    reminders: [0],
    snoozedUntil: '2026-12-15T10:45:00.000Z',
  }),
  task('done', 'a6', {
    start: due(0, '10:00'),
    reminders: [0],
    completedAt: '2026-12-14T10:00:00.000Z',
  }),
  task('evening', 'a7', {
    start: due(0),
    evening: true,
    reminders: [18 * 60],
    pinnedAt: 'x',
    section: 's1',
  }),
  task('late', 'a8', { start: due(-2), deadline: due(0), reminders: [9 * 60] }),
  task('full', 'a9', {
    start: due(5, '12:00'),
    reminders: Array.from({ length: MAX_REMINDERS }, (_, i) => -i * 5),
  }),
  // The rest of a row's lines: "Thursday at 09:00", "Overdue since …", "Snoozed, was at …",
  // "Snoozed", "Routine · 1 of 3 today"
  task('ahead', 'b1', { start: due(2, '09:00'), reminders: [-24 * 60] }),
  task('overdue', 'b2', {
    start: due(-1),
    deadline: due(-1, '09:00'),
    deadlineReminders: [60],
  }),
  task('snoozed today', 'b3', {
    start: due(0, '09:00'),
    snoozedUntil: '2026-12-15T10:30:00.000Z',
  }),
  task('snoozed bare', 'b4', { snoozedUntil: '2026-12-15T12:00:00.000Z' }),
  record('water', ME, {
    type: 'habit',
    fields: { name: 'Water', goal: { per: 'day', count: 3 }, order: 'a2', startDate: '2026-12-01' },
  }),
  record('water-prefs', ME, {
    type: 'habitPrefs',
    fields: { habit: 'water', reminders: ['10:00'] },
  }),
  record('water-log', ME, {
    type: 'habitLog',
    fields: { habit: 'water', user: ME, year: 2026, days: { [TODAY]: checkin } },
  }),
  // An amount, a few of it a tap: 10 of 20 pages, 5 a tap, are 2 of 4
  record('pages', ME, {
    type: 'habit',
    fields: {
      name: 'Pages',
      goal: { per: 'day', count: 1 },
      amount: { target: 20, unit: 'pages', step: 5 },
      order: 'a3',
      startDate: TODAY,
    },
  }),
  record('pages-prefs', ME, {
    type: 'habitPrefs',
    fields: { habit: 'pages', reminders: ['10:30', '20:30'] },
  }),
  record('pages-log', ME, {
    type: 'habitLog',
    fields: {
      habit: 'pages',
      user: ME,
      year: 2026,
      days: { [TODAY]: { ...checkin, fields: { count: 10 } } },
    },
  }),
  task('trashed list', 'a0', { start: due(0, '11:00'), reminders: [0] }, 'gone'),
  record('inboxed', ME, {
    type: 'item',
    fields: { kind: 'task', title: '', order: 'b0', start: due(0, '16:00'), reminders: [0] },
  }),
  record('seen-timed', ME, {
    type: 'reminderSeen',
    fields: { item: 'timed', at: Date.parse('2026-12-15T08:00:00Z') },
  }),
  record('follow-late', ME, { type: 'follow', fields: { item: 'late', on: true } }),
  record('follow-deadline', ME, { type: 'follow', fields: { item: 'deadline', on: false } }),
];
const local = (r: (typeof RECORDS)[number]): LocalRecord =>
  ({
    ...r,
    keyId: `${r.spaceId}:1`,
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  }) as unknown as LocalRecord;

type Reminding = Pick<TimelineEntry, 'id' | 'at' | 'source' | 'occ'> & { type: 'item' | 'habit' };
/** What a task's notification says (`native/snapshot.ts`): its line, countdown and opened text */
function taskAlarm(e: Reminding) {
  const { fields: f } = RECORDS.find((r) => r.id === e.id)!.payload as object as {
    fields: ItemFields;
  };
  const of = forOccurrence(f, e.occ);
  const source = e.source as ReminderSource;
  const until = countdownTo(of, source, e.at);
  const text = notePreview(f.body ?? '', 6).join(' ');
  const lines = f.checklistMode ? checklistItems(f.checklist).filter((l) => l.text.trim()) : [];
  return {
    note: noteFacts(taskLine(of, source, e.at), e as TimelineEntry, true),
    until: until ? wallClock(until) : null,
    notes: text.length > 200 ? `${text.slice(0, 200).trimEnd()}…` : text || null,
    checked:
      !text && lines.length
        ? { done: lines.filter((l) => l.done).length, total: lines.length }
        : null,
    goal: null,
  };
}
/** The same of a routine's, its counts in taps */
function routineAlarm(e: Reminding) {
  const h = resolveHabits(RECORDS.map(local)).get(e.id)!;
  const step = Math.max(1, h.routine.amount.step);
  const day = localDate(e.at);
  const target = Math.ceil(dayProgress(h.data, day).need / step);
  const count = Math.floor((h.data.checkins[day]?.count ?? 0) / step);
  const line = routineLine({
    count,
    target,
    later: laterReminder(h.reminders, e.at),
    streak: e.source === 'streak',
  });
  return {
    note: noteFacts(line, e as TimelineEntry, true),
    until: null,
    notes: null,
    checked: null,
    goal: target > 1 ? { done: count, total: target } : null,
  };
}

/** Moments in Berlin: before the first, mid-morning, the evening, three days on */
const MOMENTS = ['2026-12-15T06:00', '2026-12-15T11:00', '2026-12-15T19:30', '2026-12-18T12:00'];

let was: string | undefined;
beforeAll(() => {
  was = env.TZ;
  env.TZ = ZONE;
  // `reminderNote` reads today from the clock: each case's moment
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterAll(() => {
  vi.useRealTimers();
  if (was === undefined) delete env.TZ;
  else env.TZ = was;
});

describe('reminders.fixture.json', () => {
  it('holds the Reminders tool and the task details as the web works them out', () => {
    // Setting TZ moves Date's zone in this process: check it did, or the fixture says nothing.
    expect(new Date('2026-12-15T12:00').getTime()).toBe(Date.parse('2026-12-15T11:00:00Z'));
    const view = project(RECORDS.map(local));
    const cases = MOMENTS.map((moment) => {
      const now = new Date(moment).getTime();
      vi.setSystemTime(now);
      const today = localDate(new Date(now));
      const timeline = reminderTimeline(
        view.reminderRecords,
        now - MISSED_DAYS * DAY,
        now + COMING_DAYS * DAY,
        now,
        1,
      );
      // `reminderSubject`'s facts (its words, "Untitled" and "Inbox", are the shell's)
      const subject = (id: string, habit: boolean) => {
        if (habit) {
          const h = view.habits.find((x) => x.id === id);
          return h
            ? {
                title: h.name,
                icon: h.icon,
                color: h.color,
                habit: true,
                listId: null,
                listName: null,
                inbox: false,
              }
            : null;
        }
        const t = view.tasks.get(id);
        if (!t) return null;
        const list = view.lists.find((l) => l.id === t.listId);
        return {
          title: plainTitle(t.title),
          icon: list?.icon ?? null,
          color: list?.color ?? null,
          habit: false,
          listId: list?.id ?? null,
          listName: list ? (list.inbox ? '' : list.name) : null,
          inbox: !!list?.inbox,
        };
      };
      // `RemindersPage.svelte`'s `kindOf`
      const kindOf = (e: TimelineEntry) =>
        e.type === 'habit' ? 'habit' : view.tasks.get(e.id)?.repeat ? 'repeat' : 'task';
      const row = (e: (typeof timeline)[number]) => {
        const task = e.type === 'item' ? view.tasks.get(e.id) : undefined;
        return {
          id: e.id,
          at: +e.at,
          source: e.source,
          occ: e.occ,
          subject: subject(e.id, e.type === 'habit'),
          kind: kindOf(e),
          date: localDate(e.at),
          note: noteFacts(reminderNote(view, e), e, e.type === 'habit' || !!task),
          // `ReminderRow.svelte`: the box (`task || habitBox`) and Snooze (`task`)
          checkable: !!task || (e.type === 'habit' && (e.occ || today) === today),
          snoozable: !!task,
        };
      };
      // `Reminders.missed`, `seen`, `unseen`, `coming`
      const byId = new Map<string, { last: (typeof timeline)[number]; occs: string[] }>();
      for (const e of timeline) {
        if (+e.at > now) break;
        const m = byId.get(e.id);
        if (!m) byId.set(e.id, { last: e, occs: [e.occ] });
        else {
          m.last = e;
          if (!m.occs.includes(e.occ)) m.occs.push(e.occ);
        }
      }
      const missed = [...byId.values()]
        .sort((a, b) => +b.last.at - +a.last.at)
        .map((m) => ({
          last: row(m.last),
          occs: m.occs,
          seen: (view.remindersSeen.get(m.last.id) ?? -1) >= +m.last.at,
          // `ReminderRow.svelte`: its time today, else its weekday
          today: localDate(m.last.at) === today,
        }));
      const coming = timeline.filter((e) => +e.at > now && +e.at <= now + COMING_DAYS * DAY);
      // `RemindersPage.svelte`'s filter, `kinds` and `days`, with none chosen and with routines
      const page = (chosen: string[]) => {
        const shows = (k: string) => !chosen.length || chosen.includes(k);
        const ids = new Map(['task', 'repeat', 'habit'].map((k) => [k, new Set<string>()]));
        for (const e of [...missed.map((r) => r.last), ...coming.map(row)])
          ids.get(e.kind)!.add(e.id);
        const kinds = [...ids]
          .map(([kind, set]) => ({ kind, count: set.size, on: chosen.includes(kind) }))
          .filter((k) => k.count || k.on);
        const days: { date: string; today: boolean; reminders: string[] }[] = [];
        for (const e of coming) {
          if (!shows(kindOf(e))) continue;
          const date = localDate(e.at);
          if (days.at(-1)?.date !== date) days.push({ date, today: date === today, reminders: [] });
          days.at(-1)!.reminders.push(`${e.id} ${+e.at}`);
        }
        if (days.length && days[0]!.date !== today)
          days.unshift({ date: today, today: true, reminders: [] });
        return {
          chosen,
          kinds: kinds.length > 1 || chosen.length ? kinds : [],
          missed: missed.filter((r) => shows(r.last.kind)).map((r) => r.last.id),
          days,
        };
      };
      const hour = new Date(now).getHours();
      // The task details' facts
      const tasks = [...view.tasks.values()].map((t) => {
        const open = !t.completedAt;
        const late =
          open &&
          ((!!t.start && t.start.date < today) || (!!t.deadline && t.deadline.date <= today));
        const sections = view.lists.find((l) => l.id === t.listId)?.sections ?? [];
        const chips = (anchor: 'start' | 'deadline') => {
          const d = anchor === 'start' ? t.start : t.deadline;
          const timed = !!d?.time;
          const tonight = anchor === 'start' && t.evening && !timed && d?.date === today;
          const set = anchor === 'start' ? t.reminders : t.deadlineReminders;
          return {
            chips: tonight
              ? eveningReminders(new Date(now))
              : [...(timed ? TIMED_REMINDERS : ALL_DAY_REMINDERS)],
            tonight: !!tonight,
            full: (set?.length ?? 0) >= MAX_REMINDERS,
          };
        };
        return {
          id: t.id,
          when: {
            day:
              t.start?.date === today
                ? t.evening
                  ? 'evening'
                  : 'today'
                : t.start?.date === addDays(today, 1) && !t.evening
                  ? 'tomorrow'
                  : null,
            tone: late ? 'late' : open && t.start?.date === today ? 'now' : null,
          },
          section: t.pinnedAt ? null : (sections.find((s) => s.id === t.section)?.id ?? null),
          sections: sections.map((s) => s.id),
          following: follows(view, t, ME),
          reminderChoices: chips('start'),
          deadlineReminderChoices: chips('deadline'),
        };
      });
      // The native app's alarms: what fired in the last 12 h and still waits, and what comes in
      // the horizon (as `native/snapshot.ts` gave the Capacitor app, but without the fired ones
      // seen on any device, which that app took back itself); floating but for a snooze.
      const alarms = reminderTimeline(
        view.reminderRecords,
        now - LOOK_BACK,
        now + REMINDER_HORIZON_DAYS * DAY,
        now,
        1,
      )
        .filter((e) => +e.at > now || (view.remindersSeen.get(e.id) ?? -1) < +e.at)
        .map((e) => ({
          // (Their subjects are the Reminders tool's, checked there.)
          id: e.id,
          at: +e.at,
          source: e.source,
          occ: e.occ,
          local: e.source === 'snooze' ? null : wallClock(e.at),
          ...(e.type === 'habit' ? routineAlarm(e) : taskAlarm(e)),
        }));
      // The overdue nudges riding along (as `native/snapshot.ts` gives them, from 12 h back): each morning's,
      // with what's overdue then; the shell words them (`nudge-text.ts`).
      const nudges = overdueNudges(
        RECORDS.map(local),
        now - LOOK_BACK,
        1,
        REMINDER_HORIZON_DAYS + 1,
      )
        .filter((n) => n.overdue.tasks.length || n.overdue.routines.length)
        .map((n) => ({
          at: +n.at,
          date: n.date,
          local: wallClock(n.at),
          tasks: n.overdue.tasks.length,
          titles: n.overdue.tasks.slice(0, 4).map((t) => plainTitle(t.title ?? '')),
          routines: n.overdue.routines.map((r) => ({
            name: r.name ?? '',
            why: r.why,
            days: r.days,
          })),
        }));
      return {
        now,
        today,
        hour,
        alarms,
        nudges,
        missed,
        unseen: missed.filter((m) => !m.seen).length,
        coming: timeline.filter((e) => +e.at > now).map(row),
        pages: [page([]), page(['habit'])],
        tasks,
      };
    });
    const evening = Array.from({ length: 24 }, (_, h) =>
      eveningReminders(new Date(2026, 11, 15, h)),
    );
    const now = JSON.parse(
      JSON.stringify({ zone: ZONE, me: ME, records: RECORDS, cases, evening }),
    ) as unknown;
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
