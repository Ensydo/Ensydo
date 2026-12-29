import { describe, expect, it } from 'vitest';
import {
  fireTimes,
  habitFireTimes,
  occurrences,
  findReminder,
  reminderSchedule,
  reminderTimeline,
  remindersSeen,
  scheduledReminders,
} from '@ensydo/kernel';
import { deriveReminderKey, reminderToken } from '@ensydo/kernel';
import { addDays, localDate } from '@ensydo/kernel';
import { resolveHabits } from '@ensydo/kernel';
import type { EventReminder } from '../src/types/event-reminders';
import type { HabitFields, ItemFields } from '../src/types/schema';
import type { LocalRecord } from '../src/types/sync/storage';

const t = '00000000100aa';
const f = <T>(v: T) => v;

/**
 * The overdue nudge turned off (nudge.ts has its own tests): these records' overdue tasks would
 * add its mornings to the schedule.
 */
const nudgeOff: LocalRecord = {
  ...({} as LocalRecord),
  id: 'settings',
  spaceId: 'me',
  keyId: 'master',
  payload: { type: 'settings', schema: 4, t, fields: { overdueNudge: 'off' } } as never,
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
};

function item(id: string, extra: Partial<Record<keyof ItemFields, unknown>> = {}): LocalRecord {
  const fields = {
    kind: f('task'),
    title: f(id),
    body: f(''),
    completedAt: f(null),
    order: f('a0'),
    deletedAt: f(null),
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, f(v)])),
  } as ItemFields;
  return {
    id,
    spaceId: 'list',
    keyId: 'list:1',
    payload: { type: 'item', schema: 4, t, fields },
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

/** A personal habit in the form tests write: its reminders, archived and check-ins along. */
type OldHabit = HabitFields & {
  reminders?: string[];
  archivedAt?: string | null;
  checkins?: Record<string, { t: string; fields: object }>;
};

/** A personal habit's records: the habit, its habitPrefs and a habitLog for its check-ins. */
function habitRecords(id: string, old: OldHabit): LocalRecord[] {
  const { reminders, archivedAt, checkins, ...fields } = old;
  const rec = (rid: string, payload: LocalRecord['payload']): LocalRecord => ({
    ...item(rid),
    spaceId: 'me',
    keyId: 'master',
    payload,
  });
  return [
    rec(id, { type: 'habit', schema: 4, t, fields }),
    rec(`${id}-prefs`, {
      type: 'habitPrefs',
      schema: 4,
      t,
      fields: { habit: id, reminders, archivedAt },
    } as never),
    rec(`${id}-log`, {
      type: 'habitLog',
      schema: 4,
      t,
      fields: { habit: id, user: 'me', year: 2026, days: checkins ?? {} },
    } as never),
  ];
}

/** A personal habit's fire times. */
const fire = (
  old: OldHabit,
  ...rest: Parameters<typeof habitFireTimes> extends [unknown, ...infer R] ? R : never
) => habitFireTimes(resolveHabits(habitRecords('h', old), 'me').get('h')!, ...rest);

describe('reminders', () => {
  it('are relative to the due time, or to midnight for all-day tasks (local time)', () => {
    const timed = item('a', { start: { date: '2026-10-12', time: '14:30' }, reminders: [0, -30] });
    expect(fireTimes((timed.payload as { fields: ItemFields }).fields)).toEqual([
      new Date(2026, 9, 12, 14, 0),
      new Date(2026, 9, 12, 14, 30),
    ]);
    const allDay = item('b', { start: { date: '2026-10-12', time: null }, reminders: [540, -900] });
    expect(fireTimes((allDay.payload as { fields: ItemFields }).fields)).toEqual([
      new Date(2026, 9, 11, 9, 0),
      new Date(2026, 9, 12, 9, 0),
    ]);
  });

  it('fire before the deadline too', () => {
    const r = item('a', {
      start: { date: '2026-10-12', time: null },
      reminders: [540],
      deadline: { date: '2026-10-14', time: '17:00' },
      deadlineReminders: [-60, 0],
    });
    expect(fireTimes((r.payload as { fields: ItemFields }).fields)).toEqual([
      new Date(2026, 9, 12, 9, 0),
      new Date(2026, 9, 14, 16, 0),
      new Date(2026, 9, 14, 17, 0),
    ]);
  });

  it('schedule only upcoming reminders of open tasks, nearest first, with snoozes', () => {
    const now = +new Date(2026, 9, 12, 12, 0);
    const due = { date: '2026-10-12', time: '14:00' };
    const records = [
      item('later', { start: due, reminders: [0] }),
      item('past', { start: due, reminders: [-180] }),
      item('done', { start: due, reminders: [0], completedAt: '2026-10-12T10:00:00Z' }),
      item('trashed', { start: due, reminders: [0], deletedAt: '2026-10-12T10:00:00Z' }),
      item('snoozed', { snoozedUntil: new Date(2026, 9, 12, 12, 15).toISOString() }),
      item('no-due', { reminders: [0] }),
      item('old-record'),
    ];
    expect(
      scheduledReminders([...records, nudgeOff], now).map((r) => [r.item_id, r.fire_at]),
    ).toEqual([
      ['snoozed', new Date(2026, 9, 12, 12, 15).toISOString()],
      ['later', new Date(2026, 9, 12, 14, 0).toISOString()],
    ]);
  });

  it('go to the server as opaque tokens that only the key matches back to the task', async () => {
    const now = +new Date(2026, 9, 12, 12, 0);
    const due = { date: '2026-10-12', time: '14:00' };
    const records = [
      item('a', { start: due, reminders: [0] }),
      item('b', { start: due, reminders: [0, -60] }),
    ];
    const key = await deriveReminderKey(new Uint8Array(32).fill(7));
    const other = await deriveReminderKey(new Uint8Array(32).fill(8));
    const schedule = await reminderSchedule([...records, nudgeOff], key, now);
    expect(schedule).toHaveLength(3);
    for (const r of schedule) {
      expect(Object.keys(r).sort()).toEqual(['fire_at', 'token']);
      expect(r.token).toMatch(/^[0-9a-f]{32}$/);
    }
    // Every reminder its own token, even two of the same task.
    expect(new Set(schedule.map((r) => r.token)).size).toBe(3);
    const at = new Date(2026, 9, 12, 14, 0).toISOString();
    const b = await reminderToken(key, 'b', at);
    expect(await findReminder(records, key, b, at)).toEqual({ spaceId: 'list', itemId: 'b' });
    // The time as milliseconds (a reminder email's link) works the same.
    expect(await findReminder(records, key, b, Date.parse(at))).toEqual({
      spaceId: 'list',
      itemId: 'b',
    });
    expect(await findReminder(records, other, b, at)).toBeNull();
    expect(
      await findReminder(records, key, b, new Date(2026, 9, 12, 13, 0).toISOString()),
    ).toBeNull();
  });

  it('skip tasks of a list in the trash', () => {
    const now = +new Date(2026, 9, 12, 12, 0);
    const list: LocalRecord = {
      ...item('list'),
      id: 'list',
      payload: {
        type: 'list',
        schema: 4,
        t,
        fields: {
          name: f('L'),
          inbox: f(false),
          order: f('a0'),
          deletedAt: f('2026-10-12T10:00:00Z'),
        },
      },
    };
    const task = item('x', { start: { date: '2026-10-13', time: null }, reminders: [540] });
    expect(scheduledReminders([list, task], now)).toEqual([]);
  });
});

describe('habit reminders', () => {
  const habit = (goal: object, checkins: Record<string, object>, extra = {}): OldHabit =>
    ({
      name: f('Read'),
      icon: f(null),
      color: f(null),
      goal: f(goal),
      reminders: f(['09:00', '21:30']),
      order: f('a0'),
      startDate: f('2026-10-01'),
      archivedAt: f(null),
      deletedAt: f(null),
      checkins: f(
        Object.fromEntries(Object.entries(checkins).map(([d, c]) => [d, { t, fields: c }])),
      ),
      ...extra,
    }) as OldHabit;
  // Thursday 15 Oct 2026, 12:00 local
  const now = new Date(2026, 9, 15, 12, 0);
  const at = (d: Date) =>
    `${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  it('fire on due days not done yet, from now on, for a week', () => {
    const h = habit({ per: 'day', count: 1, days: [1, 4, 5] }, { '2026-10-16': { count: 1 } });
    // 15–21 Oct: today at 21:30 (9:00 is past), Friday is done, then Monday.
    expect(fire(h, now, 1, 7).map(at)).toEqual(['15 21:30', '19 09:00', '19 21:30']);
    expect(fire(habit({ per: 'day', count: 1 }, {}, { archivedAt: f('x') }), now)).toEqual([]);
  });

  it('weekly goals remind every day until the week is done', () => {
    const h = habit(
      { per: 'week', count: 2 },
      { '2026-10-13': { count: 1 }, '2026-10-14': { count: 1 } },
    );
    // This week (12–18 Oct) is done; next week starts Mon 19.
    expect(fire(h, now, 1, 7).map(at)).toEqual([
      '19 09:00',
      '19 21:30',
      '20 09:00',
      '20 21:30',
      '21 09:00',
      '21 21:30',
    ]);
  });

  it('an amount reminds until all of it is there, not only until the first step (4hmBGNL8)', () => {
    const pages = { kind: f('build'), amount: f({ target: 20, unit: 'pages', step: 5 }) };
    const some = habit({ per: 'day', count: 1 }, { '2026-10-15': { count: 10 } }, pages);
    expect(fire(some, now, 1, 1).map(at)).toEqual(['15 21:30']);
    const all = habit({ per: 'day', count: 1 }, { '2026-10-15': { count: 20 } }, pages);
    expect(fire(all, now, 1, 1)).toEqual([]);
  });

  it('a chore reminds from its due date until done; Avoid never reminds (4hmBGNL8)', () => {
    const chore = {
      kind: f('chore'),
      often: f({ type: 'every', n: 1, unit: 'week', from: 'done' }),
    };
    // Done Tuesday 13 Oct: due Tuesday 20, then every day until it's done.
    const h = habit({ per: 'week', count: 1 }, { '2026-10-13': { count: 1 } }, chore);
    expect(fire(h, now, 1, 7).map(at)).toEqual(['20 09:00', '20 21:30', '21 09:00', '21 21:30']);
    const avoid = { kind: f('avoid'), often: f({ type: 'times', per: 'day', count: 0 }) };
    expect(fire(habit({ per: 'day', count: 1 }, {}, avoid), now, 1, 7)).toEqual([]);
  });

  it('are scheduled with the tasks, for the next 35 days', () => {
    const out = scheduledReminders(
      [...habitRecords('habit', habit({ per: 'day', count: 1 }, {})), nudgeOff],
      +now,
    );
    expect(out[0]).toMatchObject({ space_id: 'me', item_id: 'habit' });
    // Twice a day from today (9:00 is past) for 35 days: someone who gets them by email or Web
    // Push only still gets them after a week without opening the app (it used to be a week).
    expect(out).toHaveLength(2 * 35 - 1);
    const last = new Date(out.at(-1)!.fire_at);
    expect([localDate(last), at(last)]).toEqual(['2026-11-18', '18 21:30']);
  });
});

describe('occurrences', () => {
  const fields = (extra: Partial<ItemFields>) =>
    ({ kind: 'task', title: 'x', ...extra }) as ItemFields;
  const hm = (d: Date) =>
    `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  it('a one-off task has one, without a due date it is ""', () => {
    const now = new Date(2026, 9, 19, 8);
    const until = new Date(2026, 10, 20);
    expect(
      occurrences(
        fields({ start: { date: '2026-10-19', time: '09:00' }, reminders: [0] }),
        now,
        until,
      ),
    ).toEqual([{ occ: '2026-10-19', times: [new Date(2026, 9, 19, 9)] }]);
    expect(occurrences(fields({ snoozedUntil: '2026-10-19T08:30:00Z' }), now, until)).toEqual([
      { occ: '', times: [new Date('2026-10-19T08:30:00Z')] },
    ]);
  });

  it('a daily task: the next ones as if each were done on its day, up to the horizon, a snooze only on the current', () => {
    const now = new Date(2026, 9, 19, 8);
    const out = occurrences(
      fields({
        start: { date: '2026-10-19', time: '09:00' },
        reminders: [0, -15],
        repeat: { freq: 'daily', interval: 1 },
        snoozedUntil: new Date(2026, 9, 19, 9, 30).toISOString(),
      }),
      now,
      new Date(2026, 9, 22),
    );
    expect(out.map((o) => [o.occ, o.times.map(hm)])).toEqual([
      ['2026-10-19', ['10-19 08:45', '10-19 09:00', '10-19 09:30']],
      ['2026-10-20', ['10-20 08:45', '10-20 09:00']],
      ['2026-10-21', ['10-21 08:45', '10-21 09:00']],
      ['2026-10-22', ['10-22 08:45', '10-22 09:00']],
      ['2026-10-23', ['10-23 08:45', '10-23 09:00']],
    ]);
  });

  it('a late repeating task: the next one is from today on, as completing it would move it', () => {
    const out = occurrences(
      fields({
        start: { date: '2026-10-10', time: '09:00' },
        reminders: [0],
        repeat: { freq: 'daily', interval: 1 },
      }),
      new Date(2026, 9, 19, 12),
      new Date(2026, 9, 20),
    );
    expect(out.map((o) => o.occ)).toEqual(['2026-10-10', '2026-10-19', '2026-10-20', '2026-10-21']);
  });

  it('a count ends it, a yearly one still has its next, the deadline moves along', () => {
    const now = new Date(2026, 9, 19, 8);
    const until = new Date(2026, 10, 20);
    const counted = occurrences(
      fields({
        start: { date: '2026-10-19', time: '09:00' },
        reminders: [0],
        repeat: { freq: 'daily', interval: 1 },
        repeatEnd: { left: 2 },
      }),
      now,
      until,
    );
    expect(counted.map((o) => o.occ)).toEqual(['2026-10-19', '2026-10-20']);
    const yearly = occurrences(
      fields({
        start: { date: '2026-10-19', time: null },
        deadline: { date: '2026-10-21', time: '12:00' },
        deadlineReminders: [0],
        repeat: { freq: 'yearly', interval: 1 },
      }),
      now,
      until,
    );
    expect(yearly.map((o) => [o.occ, o.times.map(hm)])).toEqual([
      ['2026-10-19', ['10-21 12:00']],
      ['2027-10-19', ['10-21 12:00']],
    ]);
    expect(yearly[1]!.times[0]!.getFullYear()).toBe(2027);
  });
});

describe('scheduledReminders of everything together', () => {
  it('keeps the nearest when there are too many, whatever they are for', () => {
    const now = +new Date(2026, 9, 21, 12);
    const at = (h: number) => +new Date(2026, 9, 21, h);
    const task = (id: string, time: string) =>
      item(id, { start: { date: '2026-10-21', time }, reminders: [0] });
    const event = (id: string, h: number) => ({ id, at: at(h) }) as EventReminder;
    const out = scheduledReminders(
      [task('late', '20:00'), task('soon', '13:00'), task('evening', '18:00'), nudgeOff],
      now,
      3,
      1,
      [event('event:c/meeting', 14), event('event:c/now', 12), event('event:c/over', 11)],
    );
    expect(out.map((r) => r.item_id)).toEqual(['event:c/now', 'soon', 'event:c/meeting']);
  });
});

describe('remindersSeen', () => {
  it("has the latest seen of each task, from any device's record", () => {
    const seen = (id: string, of: string, at: number): LocalRecord => ({
      ...item(id),
      payload: { type: 'reminderSeen', schema: 4, t, fields: { item: of, at } } as never,
    });
    const records = [
      item('call'),
      seen('a', 'call', 1000),
      seen('b', 'call', 3000),
      seen('c', 'call', 2000),
      seen('d', 'tax', 500),
    ];
    expect([...remindersSeen(records)]).toEqual([
      ['call', 3000],
      ['tax', 500],
    ]);
  });
});

describe('scheduledReminders of an on-schedule repeat', () => {
  it('reminds at each coming occurrence, even while one is still open', () => {
    const now = +new Date(2026, 9, 19, 10);
    const late = item('pill', {
      start: { date: '2026-10-17', time: '09:00' },
      reminders: [0],
      repeat: { freq: 'daily', interval: 1 },
    });
    const after = item('water', {
      start: { date: '2026-10-17', time: '09:00' },
      reminders: [0],
      repeat: { freq: 'daily', interval: 1, from: 'done' },
    });
    const times = scheduledReminders([late, after, nudgeOff], now).map((r) => [
      r.item_id,
      localDate(new Date(r.fire_at)),
    ]);
    // Every day for the next 35 days (it used to be a week, so the server's schedule ran out after it).
    const days = Array.from({ length: 35 }, (_, i) => addDays('2026-10-20', i));
    expect(times).toEqual(days.map((d) => ['pill', d]));
  });
});

describe('reminderTimeline', () => {
  const now = +new Date(2026, 9, 21, 12);
  const week = 7 * 86_400_000;
  const show = (records: LocalRecord[]) =>
    reminderTimeline(records, now - week, now + week, now).map(
      (e) =>
        `${e.id} ${e.source} ${e.at.getDate()} ${String(e.at.getHours()).padStart(2, '0')}:${String(e.at.getMinutes()).padStart(2, '0')}`,
    );

  it('keeps fired reminders of open tasks, drops done ones', () => {
    const open = item('dentist', {
      start: { date: '2026-10-21', time: '10:00' },
      reminders: [-15, 0],
    });
    const done = item('done', {
      start: { date: '2026-10-21', time: '10:00' },
      reminders: [0],
      completedAt: '2026-10-21T08:00:00Z',
    });
    const later = item('tax', {
      deadline: { date: '2026-10-22', time: '09:00' },
      deadlineReminders: [0],
    });
    expect(show([open, done, later])).toEqual([
      'dentist start 21 09:45',
      'dentist start 21 10:00',
      'tax deadline 22 09:00',
    ]);
  });

  it('drops reminders a snooze put off', () => {
    const snoozed = item('call', {
      start: { date: '2026-10-21', time: '10:00' },
      reminders: [0],
      snoozedUntil: new Date(2026, 9, 21, 10, 15).toISOString(),
    });
    expect(show([snoozed])).toEqual(['call snooze 21 10:15']);
    const ahead = item('call', {
      start: { date: '2026-10-21', time: '10:00' },
      reminders: [0],
      snoozedUntil: new Date(2026, 9, 21, 13).toISOString(),
    });
    expect(show([ahead])).toEqual(['call snooze 21 13:00']);
  });

  it("lists an on-schedule repeat's missed occurrences", () => {
    const water = item('water', {
      start: { date: '2026-10-19', time: '09:00' },
      reminders: [0],
      repeat: { freq: 'daily', interval: 1 },
    });
    const missed = reminderTimeline([water], now - week, now, now);
    expect(missed.map((e) => e.occ)).toEqual(['2026-10-19', '2026-10-20', '2026-10-21']);
    // Ahead: from tomorrow on.
    const ahead = reminderTimeline([water], now + 1, now + 2 * 86_400_000, now);
    expect(ahead.map((e) => e.occ)).toEqual(['2026-10-22', '2026-10-23']);
  });

  it('lists nothing missed after the day a repeat ended', () => {
    const course = item('course', {
      start: { date: '2026-10-18', time: '09:00' },
      reminders: [0],
      repeat: { freq: 'daily', interval: 1 },
      repeatEnd: { until: '2026-10-19' },
    });
    const missed = reminderTimeline([course], now - week, now, now);
    expect(missed.map((e) => e.occ)).toEqual(['2026-10-18', '2026-10-19']);
  });

  it('has a reminder due this very moment once, as one that fired', () => {
    const records = [
      item('call', { start: { date: '2026-10-21', time: '12:00' }, reminders: [0] }),
      ...habitRecords('stretch', {
        name: f('Stretch'),
        goal: f({ per: 'day', count: 1 }),
        reminders: f(['12:00']),
        order: f('a0'),
        startDate: f('2026-10-21'),
        archivedAt: f(null),
        deletedAt: f(null),
        checkins: f({}),
      } as OldHabit),
    ];
    const at = (from: number, to: number) =>
      reminderTimeline(records, from, to, now)
        .filter((e) => +e.at === now)
        .map((e) => e.id);
    expect(at(now - week, now).sort()).toEqual(['call', 'stretch']);
    expect(at(now - week, now + week).sort()).toEqual(['call', 'stretch']);
    // Opened right as it's due.
    expect(at(now, now + week).sort()).toEqual(['call', 'stretch']);
  });

  it("keeps a habit's reminders from today until it's done", () => {
    const habit = (checkins: Record<string, object>): LocalRecord[] =>
      habitRecords('stretch', {
        name: f('Stretch'),
        goal: f({ per: 'day', count: 1 }),
        reminders: f(['08:00', '20:30']),
        order: f('a0'),
        startDate: f('2026-10-01'),
        archivedAt: f(null),
        deletedAt: f(null),
        checkins: f(
          Object.fromEntries(Object.entries(checkins).map(([d, c]) => [d, { t, fields: c }])),
        ),
      } as OldHabit);
    const open = reminderTimeline(habit({}), now - week, now + 86_400_000, now);
    expect(open.map((e) => `${e.occ} ${e.at.getHours()}`)).toEqual([
      '2026-10-21 8',
      '2026-10-21 20',
      '2026-10-22 8',
    ]);
    const done = reminderTimeline(habit({ '2026-10-21': { count: 1 } }), now - week, now, now);
    expect(done).toEqual([]);
  });

  it("shows a habit's coming reminders as far ahead as a daily repeat's, and no further", () => {
    // The Reminders tool's week ends at this time in 7 days: the 8:00 ones of 22–28 Oct are in
    // it for both, 29 Oct's isn't, though the server's schedule goes on for 35 days.
    const stretch = habitRecords('stretch', {
      name: f('Stretch'),
      goal: f({ per: 'day', count: 1 }),
      reminders: f(['08:00']),
      order: f('a0'),
      startDate: f('2026-10-01'),
      archivedAt: f(null),
      deletedAt: f(null),
      checkins: f({ '2026-10-21': { t, fields: { count: 1 } } }),
    } as OldHabit);
    const pill = item('pill', {
      start: { date: '2026-10-21', time: '08:00' },
      reminders: [0],
      repeat: { freq: 'daily', interval: 1 },
    });
    const coming = (records: LocalRecord[]) =>
      reminderTimeline(records, now - week, now + week, now)
        // (Its streak reminders at 18:00 aside: streak-reminder.test.ts)
        .filter((e) => +e.at > now && e.source !== 'streak')
        .map((e) => e.occ);
    const days = Array.from({ length: 7 }, (_, i) => addDays('2026-10-22', i));
    expect(coming(stretch)).toEqual(days);
    expect(coming([pill])).toEqual(days);
  });
});

// Run in several zones by vitest.config.ts. EU clocks change on 29 Mar and 25 Oct 2026, US ones
// on 8 Mar and 1 Nov.
describe('reminders across DST changes, month ends and leap days', () => {
  const DAY = 1440;
  const NINE = 9 * 60;
  const local = (d: Date) =>
    `${localDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const allDay = (date: string, reminders: number[]) =>
    fireTimes({
      kind: 'task',
      title: 'x',
      start: { date, time: null },
      reminders,
    } as ItemFields).map(local);

  it.each([
    ['2026-03-30', '2026-03-28', '2026-03-29'],
    ['2026-03-09', '2026-03-07', '2026-03-08'],
    ['2026-10-26', '2026-10-24', '2026-10-25'],
    ['2026-11-02', '2026-10-31', '2026-11-01'],
  ])('all-day "N days before, 9:00" stays at 9:00 when due %s', (due, twoBefore, dayBefore) => {
    expect(allDay(due, [-2 * DAY + NINE, -DAY + NINE, NINE])).toEqual([
      `${twoBefore} 09:00`,
      `${dayBefore} 09:00`,
      `${due} 09:00`,
    ]);
  });

  it('all-day reminders on the day of the change itself', () => {
    for (const due of ['2026-03-29', '2026-03-08', '2026-10-25', '2026-11-01'])
      expect(allDay(due, [NINE, 23 * 60 + 30])).toEqual([`${due} 09:00`, `${due} 23:30`]);
  });

  it('all-day reminders a week back across a month end, a year end and a leap day', () => {
    expect(allDay('2028-03-01', [-DAY + NINE])).toEqual(['2028-02-29 09:00']);
    expect(allDay('2027-03-01', [-DAY + NINE])).toEqual(['2027-02-28 09:00']);
    expect(allDay('2027-01-03', [-7 * DAY + NINE])).toEqual(['2026-12-27 09:00']);
    expect(allDay('2026-04-01', [-2 * DAY + NINE])).toEqual(['2026-03-30 09:00']);
  });

  it("an all-day deadline's reminders too", () => {
    const fields = {
      kind: 'task',
      title: 'x',
      deadline: { date: '2026-10-26', time: null },
      deadlineReminders: [-DAY + NINE],
    } as ItemFields;
    expect(fireTimes(fields).map(local)).toEqual(['2026-10-25 09:00']);
  });

  it('timed reminders are real time before the due time, a DST change in between or not', () => {
    for (const date of ['2026-03-29', '2026-03-08', '2026-10-25', '2026-11-01']) {
      const due = { date, time: '12:00' };
      const [dayBefore, hourBefore] = fireTimes({
        kind: 'task',
        title: 'x',
        start: due,
        reminders: [-DAY, -60],
      } as ItemFields);
      const anchor = +new Date(`${date}T12:00`);
      expect(anchor - +dayBefore!).toBe(DAY * 60_000);
      expect(anchor - +hourBefore!).toBe(60 * 60_000);
    }
  });

  it("a daily all-day repeat's occurrences stay at 9:00 through the change", () => {
    const out = occurrences(
      {
        kind: 'task',
        title: 'x',
        start: { date: '2026-10-23', time: null },
        reminders: [NINE, -DAY + NINE],
        repeat: { freq: 'daily', interval: 1 },
      } as ItemFields,
      new Date(2026, 9, 23, 8),
      new Date(2026, 10, 3),
      12,
    );
    for (const o of out) {
      expect(o.times.map(local)).toEqual([`${addDays(o.occ, -1)} 09:00`, `${o.occ} 09:00`]);
    }
    expect(out.map((o) => o.occ)).toContain('2026-11-02');
  });

  it('a habit reminds at its time each day through the change', () => {
    const habit = {
      name: 'Read',
      icon: null,
      color: null,
      goal: { per: 'day', count: 1 },
      reminders: ['07:30'],
      order: 'a0',
      startDate: '2026-10-01',
      archivedAt: null,
      deletedAt: null,
      checkins: {},
    } as unknown as OldHabit;
    expect(fire(habit, new Date(2026, 9, 23, 12), 1, 10).map(local)).toEqual(
      Array.from({ length: 9 }, (_, i) => `${addDays('2026-10-24', i)} 07:30`),
    );
  });
});
