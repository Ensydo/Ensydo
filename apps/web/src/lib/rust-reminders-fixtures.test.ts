import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import {
  addDays,
  follows,
  MAX_REMINDERS,
  formatHlc,
  nudges as overdueNudges,
  localDate,
  PAYLOAD_SCHEMA,
  project,
  REMINDER_HORIZON_DAYS,
  reminderTimeline,
  type LocalRecord,
} from '@ensydo/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_DAY_REMINDERS, eveningReminders, TIMED_REMINDERS } from './dates';
import { plainTitle } from './links';
import { COMING_DAYS, MISSED_DAYS } from './workspace/reminders.svelte';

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
  task('timed', 'a0', { start: due(0, '09:00'), reminders: [0, -15], section: 's1' }),
  task('morning', 'a1', { start: due(0), reminders: [9 * 60, -DAY / 60_000 + 9 * 60] }),
  task('tomorrow', 'a2', { start: due(1, '08:00'), reminders: [-30], section: 's2' }),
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

/** Moments in Berlin: before the first, mid-morning, the evening, three days on */
const MOMENTS = ['2026-12-15T06:00', '2026-12-15T11:00', '2026-12-15T19:30', '2026-12-18T12:00'];

let was: string | undefined;
beforeAll(() => {
  was = env.TZ;
  env.TZ = ZONE;
});
afterAll(() => {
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
      const row = (e: (typeof timeline)[number]) => ({
        id: e.id,
        at: +e.at,
        source: e.source,
        occ: e.occ,
        subject: subject(e.id, e.type === 'habit'),
      });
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
        }));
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
      // the horizon (as `native/snapshot.ts` gave the Capacitor app); floating but for a snooze.
      const alarms = reminderTimeline(
        view.reminderRecords,
        now - LOOK_BACK,
        now + REMINDER_HORIZON_DAYS * DAY,
        now,
        1,
      ).map((e) => ({
        // (Their subjects are the Reminders tool's, checked there.)
        id: e.id,
        at: +e.at,
        source: e.source,
        occ: e.occ,
        local: e.source === 'snooze' ? null : wallClock(e.at),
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
