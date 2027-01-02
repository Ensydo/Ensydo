import 'fake-indexeddb/auto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import { eventReminders, REMINDER_HORIZON_DAYS, utf8 } from '@ensydo/kernel';
import { parseCalendar } from '@ensydo/kernel/calendar';
import { calendarLink } from '@ensydo/kernel/calendar-fetch';
import type { Calendar, List, Task } from '#lib/tasks.js';

// The same stand-ins as calendars.svelte.test.ts: the real ones reach SvelteKit's runtime.
vi.mock('#lib/app.svelte.js', () => ({ app: { db: null, local: false } }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { undoable: () => {} } }));
vi.mock('#lib/report.js', () => ({ reportError: () => {} }));
vi.mock('#lib/calendar-direct.js', () => ({ fetchesDirectly: true, fetchDirect: () => null }));
vi.mock('#lib/api.js', () => ({ NetworkError: class extends Error {}, fetchCalendar: () => null }));

const { Calendars, refreshAfter, retryAfter } = await import('./workspace/calendars.svelte.js');
const { coversDay, normalizeCalendarUrl, shortCalendarUrl } = await import('./calendars.js');
const { addDays, localDate } = await import('./dates.js');
const { arrange, defaultConfig, withEventDays } = await import('./arrange.js');
type Workspace = import('./workspace/workspace.svelte.js').Workspace;

/**
 * The Rust core's calendar fixtures (crates/ensydo-core, `screens/calendars.rs`): when a calendar
 * is due again (`refreshAfter`, `retryAfter`), which links are fetched (`calendarLink`), stored and
 * shown short (`normalizeCalendarUrl`, `shortCalendarUrl`), and the
 * events Today shows (`Calendars.between` with `inToday`, split by `coversDay` as ScheduleBlock
 * does) with the facts the native app words (`eventTime`'s comparisons and its time, past), in two
 * zones, Upcoming's week of them by day (`ScheduleBlock` with `days={7}`), and the event reminders
 * the phone's alarms carry (`eventReminders` as `storeReminders` calls it, over the alarms' days:
 * 12 h back to `REMINDER_HORIZON_DAYS` ahead of now).
 * tests/calendar_fixtures.rs checks the core against it. After changing either:
 * `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-calendar-today` in `apps/web`, then `pnpm format`.
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/calendars.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const ics = (...events: string[][]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//EN',
    ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']),
    'END:VCALENDAR',
    '',
  ].join('\r\n');

/** An event at local wall-clock times (floating: the host's zone) */
const at = (uid: string, title: string, start: string, end: string, ...extra: string[]) => [
  `UID:${uid}`,
  `SUMMARY:${title}`,
  `DTSTART:${start}`,
  `DTEND:${end}`,
  ...extra,
];
const allDay = (uid: string, title: string, start: string, end: string, ...extra: string[]) => [
  `UID:${uid}`,
  `SUMMARY:${title}`,
  `DTSTART;VALUE=DATE:${start}`,
  `DTEND;VALUE=DATE:${end}`,
  ...extra,
];

/** Around 2026-12-15 (and the same file read on other days) */
const DECEMBER = ics(
  at('lunch', 'Lunch', '20261215T120000', '20261215T130000'),
  at('breakfast', 'Breakfast', '20261215T080000', '20261215T083000'),
  allDay('trip', 'Trip', '20261214', '20261217'),
  allDay('day', 'Holiday', '20261215', '20261216'),
  allDay('ended', 'Ended yesterday', '20261214', '20261215'),
  at('night', 'Night shift', '20261214T230000', '20261215T010000'),
  at('late', 'Late show', '20261215T230000', '20261216T010000'),
  at('midnight', 'At midnight', '20261215T000000', '20261215T000000'),
  at('before', 'Ends at midnight', '20261214T220000', '20261215T000000'),
  at('after', 'Starts tomorrow', '20261216T000000', '20261216T010000'),
  at('cancelled', 'Called off', '20261215T090000', '20261215T100000', 'STATUS:CANCELLED'),
  at('free', 'Focus', '20261215T140000', '20261215T150000', 'TRANSP:TRANSPARENT'),
  at(
    'call',
    'Standup',
    '20261215T093000',
    '20261215T094500',
    'LOCATION:https://meet.google.com/abc-defg-hij',
  ),
  at('b1', 'banana', '20261215T160000', '20261215T170000'),
  at('b2', 'Apple', '20261215T160000', '20261215T170000'),
  at('b3', 'apple', '20261215T160000', '20261215T170000'),
  at('b4', '', '20261215T160000', '20261215T170000'),
  at(
    'daily',
    'Daily',
    '20261201T070000',
    '20261201T071500',
    'RRULE:FREQ=DAILY;COUNT=30',
    'EXDATE:20261216T070000',
  ),
  ['UID:utc', 'SUMMARY:In UTC', 'DTSTART:20261215T180000Z', 'DTEND:20261215T183000Z'],
);

/** Another calendar: one of its events at the same time as one of the first */
const WORK = ics(
  at('lunch', 'Lunch', '20261215T120000', '20261215T130000'),
  allDay('conf', 'Conference', '20261215', '20261216'),
);

/** Over the night the clocks go forward in Europe (2026-03-29) */
const SPRING = ics(
  at('early', 'Early', '20260329T010000', '20260329T040000'),
  allDay('sunday', 'Sunday', '20260329', '20260330'),
  at('evening', 'Evening', '20260329T200000', '20260329T210000'),
);

/** A calendar whose events set their own alarms, one the user declined (as the calendar's name) */
const alarm = (trigger: string) => [
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  `TRIGGER:${trigger}`,
  'END:VALARM',
];
const MEET = ics(
  at(
    'two',
    'Two alarms',
    '20261215T150000',
    '20261215T160000',
    ...alarm('-PT15M'),
    ...alarm('-PT1H'),
  ),
  at('none', 'No alarm', '20261215T160000', '20261215T170000'),
  at(
    'declined',
    'Declined',
    '20261215T170000',
    '20261215T180000',
    'ATTENDEE;PARTSTAT=DECLINED:mailto:Meet',
    ...alarm('-PT10M'),
  ),
  at(
    'weekly',
    'Weekly',
    '20261201T100000',
    '20261201T110000',
    'RRULE:FREQ=WEEKLY;COUNT=10',
    ...alarm('-PT5M'),
  ),
  allDay('offsite', 'Offsite', '20261216', '20261217', 'LOCATION: Hall 2 ', ...alarm('-PT15H')),
);

interface Cal {
  id: string;
  body: string;
  color: string;
  hidden?: boolean;
  inToday?: boolean;
  /** `EVENT_NOTIFY` */
  notify?: string;
  notifyAllDay?: boolean;
}

const CALENDARS: Cal[] = [
  { id: 'home', body: DECEMBER, color: 'green', notify: '10' },
  { id: 'work', body: WORK, color: 'blue', notify: '0', notifyAllDay: false },
  { id: 'hidden', body: WORK, color: 'red', hidden: true, notify: '30' },
  { id: 'notToday', body: WORK, color: 'red', inToday: false },
  { id: 'spring', body: SPRING, color: 'violet', notify: '60' },
  { id: 'meet', body: MEET, color: 'orange', inToday: false, notify: 'alarms' },
];

const CASES = [
  { name: 'berlin-day', zone: 'Europe/Berlin', day: '2026-12-15', time: '12:00' },
  { name: 'berlin-morning', zone: 'Europe/Berlin', day: '2026-12-15', time: '08:15' },
  { name: 'berlin-next-day', zone: 'Europe/Berlin', day: '2026-12-16', time: '00:30' },
  { name: 'berlin-later', zone: 'Europe/Berlin', day: '2026-12-22', time: '23:59' },
  { name: 'new-york-day', zone: 'America/New_York', day: '2026-12-15', time: '12:00' },
  { name: 'berlin-spring', zone: 'Europe/Berlin', day: '2026-03-29', time: '12:00' },
  { name: 'new-york-spring', zone: 'America/New_York', day: '2026-03-29', time: '12:00' },
];

const calendar = (c: Cal, i: number) =>
  ({
    id: c.id,
    name: c.id,
    color: c.color,
    source: { kind: 'ics', url: `https://cal.example/${c.id}.ics` },
    hidden: !!c.hidden,
    inToday: c.inToday ?? true,
    notify: c.notify ?? 'off',
    notifyAllDay: c.notifyAllDay ?? true,
    viaServer: true,
    order: `a${i}`,
  }) as Calendar;

/** Minutes from local midnight */
const minutesOf = (ms: number) => {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
};

/** Whole days from `a` to `b` (`YYYY-MM-DD`) */
const daysFrom = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00Z`) - Date.parse(`${a}T00:00Z`)) / 86_400_000);

/**
 * `eventTime(e, day, today)` (calendars.ts) as the facts the native app words: its branches in its
 * order, minutes for `hm`, the day and how far for `dayLabel`.
 */
function timeOf(
  all: boolean,
  start: number,
  end: number,
  last: string | null,
  day: string,
  today: string,
) {
  if (all) {
    return last! > day
      ? {
          kind: 'until',
          day: last,
          days: daysFrom(today, last!),
          thisYear: last!.slice(0, 4) === today.slice(0, 4),
        }
      : { kind: 'allDay' };
  }
  const startDay = localDate(new Date(start));
  const endDay = localDate(new Date(end - 1));
  if (endDay > day && startDay < day) return { kind: 'allDay' };
  if (endDay > day) return { kind: 'from', start: minutesOf(start) };
  if (startDay < day) return { kind: 'untilTime', end: minutesOf(end) };
  return end > start
    ? { kind: 'between', start: minutesOf(start), end: minutesOf(end) }
    : { kind: 'at', start: minutesOf(start) };
}

/**
 * What the Schedule shows on `today` at `now` over `days` days, in the process's zone: each day
 * as ScheduleBlock's `byDay` (`between` that day with `inToday`, split by `coversDay`), the days
 * without events left out.
 */
function schedule(today: string, now: number, days: number) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i);
    return { date, days: i, ...events(today, date, now) };
  }).filter((d) => d.chips.length || d.rows.length);
}

/** The calendars read on `today`, their occurrences parsed */
function read(today: string) {
  const calendars = CALENDARS.map(calendar);
  const cals = new Calendars({
    data: { view: { calendars } },
    nav: { today },
  } as unknown as Workspace);
  const from = new Date(`${addDays(today, -30)}T00:00`).getTime();
  const to = new Date(`${addDays(today, 400)}T00:00`).getTime();
  cals.occurrences = new Map(
    CALENDARS.map((c) => [c.id, parseCalendar(c.body, { from, to }).occurrences]),
  );
  return { cals, calendars };
}

/** The events of `day`, seen from that day, with the calendars read on `today` */
function events(today: string, day: string, now: number) {
  const { cals } = read(today);
  const found = cals.between(day, addDays(day, 1), (c) => c.inToday);
  const row = (e: (typeof found)[number]) => {
    const all = e.allDay;
    const start = all ? new Date(`${e.start as string}T00:00`).getTime() : (e.start as number);
    const end = all ? new Date(`${e.end as string}T00:00`).getTime() : (e.end as number);
    const last = all ? addDays(e.end as string, -1) : null;
    return {
      key: e.key,
      calendarId: e.calendar.id,
      title: e.title,
      color: e.calendar.color,
      free: e.free,
      joinUrl: e.joinUrl,
      allDay: all,
      startMs: start,
      endMs: end,
      startDate: all ? (e.start as string) : null,
      lastDate: last,
      // eventTime's comparisons
      beganBefore: all ? (e.start as string) < day : localDate(new Date(start)) < day,
      endsAfter: all ? last! > day : localDate(new Date(end - 1)) > day,
      past: !all && end <= now,
      time: timeOf(all, start, end, last, day, today),
    };
  };
  return {
    chips: found.filter((e) => coversDay(e, day)).map(row),
    rows: found.filter((e) => !coversDay(e, day)).map(row),
  };
}

/** The event reminders the alarms carry at `now`: `storeReminders`' call over the alarms' days */
function reminders(today: string, now: number) {
  const { cals, calendars } = read(today);
  return eventReminders(
    calendars.map((calendar) => ({
      calendar,
      occurrences: cals.occurrences.get(calendar.id) ?? [],
    })),
    now - 12 * 3_600_000,
    // To the horizon from now, as the task reminders
    REMINDER_HORIZON_DAYS + 0.5,
    (o, c) => cals.declined(o, c),
  );
}

/**
 * Upcoming by date (6zRmgfRH, JYUtw1eS): a week of events around 2026-12-15 in Berlin (lunch, a
 * party into tomorrow, a fair over two days, one on the week's last day and one after it) and two
 * tasks, as the core's tests/screens_calendars.rs `week_file` and `week_with_tasks` have them;
 * then the tasks moved as its `upcoming_by_date_puts_each_day_s_events_under_its_day` moves them.
 */
const WEEK = ics(
  ['UID:l', 'SUMMARY:Lunch', 'DTSTART:20261215T110000Z', 'DTEND:20261215T120000Z'],
  ['UID:p', 'SUMMARY:Party', 'DTSTART:20261215T200000Z', 'DTEND:20261216T010000Z'],
  allDay('f', 'Fair', '20261217', '20261219'),
  ['UID:s', 'SUMMARY:Last', 'DTSTART:20261221T090000Z', 'DTEND:20261221T100000Z'],
  ['UID:x', 'SUMMARY:Far', 'DTSTART:20261222T090000Z', 'DTEND:20261222T100000Z'],
);
const WEEK_TASKS = [
  [
    { id: 't1', title: 'Call the dentist', date: '2026-12-16' },
    { id: 't2', title: 'Water the plants', date: '2026-12-19' },
  ],
  [
    { id: 't1', title: 'Call the dentist', date: '2026-12-20' },
    { id: 't2', title: 'Water the plants', date: '2026-12-17' },
  ],
];

/** Upcoming's groups by date with the week's events under their days (`drag.shownSmartGroups`) */
function upcomingByDay(today: string, tasks: { id: string; title: string; date: string }[]) {
  const home: Cal = { id: 'home', body: WEEK, color: 'green' };
  const cals = new Calendars({
    data: { view: { calendars: [calendar(home, 0)] } },
    nav: { today },
  } as unknown as Workspace);
  const from = new Date(`${addDays(today, -30)}T00:00`).getTime();
  const to = new Date(`${addDays(today, 400)}T00:00`).getTime();
  cals.occurrences = new Map([['home', parseCalendar(WEEK, { from, to }).occurrences]]);
  const list = { id: 'l', name: 'L' } as List;
  const shown = tasks.map(
    (t) =>
      ({
        ...t,
        listId: 'l',
        order: t.id,
        start: { date: t.date, time: null },
        deadline: null,
        completedAt: null,
        pinnedAt: null,
        priority: 0,
        tags: [],
        comments: [],
      }) as unknown as Task,
  );
  const groups = arrange(shown, defaultConfig('upcoming'), { lists: [list], today });
  return withEventDays(groups, cals.schedule(today, 7), today).map((g) => ({
    date: /^\d{4}-/.test(g.key) ? g.key : null,
    events: 'events' in g ? [...g.events.chips, ...g.events.rows].map((e) => e.title) : [],
    tasks: g.tasks.map((t) => t.id),
  }));
}

const LINKS = [
  'https://cal.example/home.ics',
  'webcal://cal.example/home.ics',
  ' WEBCALS://cal.example/home.ics ',
  'https://user:secret@cal.example/private.ics',
  'http://cal.example:8080/feed?token=abc',
  'ftp://cal.example/home.ics',
  'cal.example/home.ics',
  'mailto:someone@example.com',
  'javascript://cal.example/%0aalert(1)',
  'https://calendar.google.com/calendar/ical/a%40group.calendar.google.com/private-x1/basic.ics',
  'https://CAL.Example/a b/ü.ics',
  'https://cal.example',
  'webcal://cal.example:443/x.ics',
  '',
];

describe('the Rust core against calendars.svelte.ts', () => {
  it('calendars.fixture.json holds when calendars are due, their links, Today and Upcoming', () => {
    const was = env.TZ;
    const cases = [];
    let byDay;
    try {
      for (const c of CASES) {
        env.TZ = c.zone;
        const now = new Date(`${c.day}T${c.time}`).getTime();
        cases.push({
          ...c,
          now,
          events: { ...events(c.day, c.day, now), reminders: reminders(c.day, now) },
          upcoming: schedule(c.day, now, 7),
        });
      }
      env.TZ = 'Europe/Berlin';
      const day = '2026-12-15';
      byDay = {
        zone: 'Europe/Berlin',
        day,
        now: new Date(`${day}T12:00`).getTime(),
        calendar: { ...calendar({ id: 'home', body: WEEK, color: 'green' }, 0), body: WEEK },
        states: WEEK_TASKS.map((tasks) => ({ tasks, groups: upcomingByDay(day, tasks) })),
      };
    } finally {
      if (was === undefined) delete env.TZ;
      else env.TZ = was;
    }
    // Setting TZ moves Date's zone in this process: check it did, or the fixture says nothing.
    const ny = cases.find((c) => c.name === 'new-york-day');
    const berlin = cases.find((c) => c.name === 'berlin-day');
    expect(ny!.now - berlin!.now).toBe(6 * 3_600_000);

    const ids = ['home', 'abc123XYZ', 'ü-cal', '😀'];
    const ats = [0, 1, 1_797_332_400_000, 1_797_332_400_123];
    const now = JSON.parse(
      JSON.stringify({
        refreshAfter: ids.flatMap((id) => ats.map((at) => ({ id, at, ms: refreshAfter(id, at) }))),
        retryAfter: ['upstream:429', 'upstream:403', 'upstream:404', 'timeout', 'not_calendar'].map(
          (error) => ({ error, ms: retryAfter(error) }),
        ),
        links: LINKS.map((raw) => {
          let href: string | null;
          try {
            href = calendarLink(raw).href;
          } catch {
            href = null;
          }
          // The core rewrites webcal:// and leaves reading the rest to the shell's parser
          const exact = href === raw.trim().replace(/^webcals?:\/\//i, 'https://');
          // Settings stores a pasted link so (`normalizeCalendarUrl`) and shows it short
          const stored = normalizeCalendarUrl(raw);
          return { raw, href, exact, stored, short: shortCalendarUrl(stored ?? raw) };
        }),
        calendars: CALENDARS.map((c, i) => ({ ...calendar(c, i), body: c.body })),
        cases,
        upcomingByDay: byDay,
      }),
    );
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    const text = new TextDecoder().decode(readFileSync(file));
    expect(JSON.parse(text)).toEqual(now);
  });
});
