import { describe, expect, it } from 'vitest';
import { resolveHabit, resolveHabits } from '@ensydo/kernel';
import type { ResolvedHabit } from '../src/types/habits';
import { habitTaggedTimes, reminderTimeline, scheduledReminders } from '@ensydo/kernel';
import type { HabitOften } from '../src/types/routines';
import type { HabitFields } from '../src/types/schema';
import {
  DEFAULT_STREAK_REMINDER,
  isStreakReminder,
  streakEndsOn,
  streakFireTimes,
  streakSetting,
  streakSettingOf,
} from '@ensydo/kernel';
import type { LocalRecord } from '../src/types/sync/storage';

const t = '00000000100aa';
/** Wednesday 21 Oct 2026, 10:00 local time; weeks start on Monday (the 19th) */
const now = new Date(2026, 9, 21, 10, 0);
const today = '2026-10-21';
const ON = DEFAULT_STREAK_REMINDER;

function rec(id: string, payload: unknown, spaceId = 'me'): LocalRecord {
  return {
    id,
    spaceId,
    keyId: 'master',
    payload: payload as LocalRecord['payload'],
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

interface Routine {
  kind?: 'build' | 'avoid' | 'chore';
  often?: HabitOften;
  /** Days done (count 1), or with a count / skipped */
  done?: (string | [string, { count?: number; skipped?: boolean }])[];
  reminders?: string[];
  startDate?: string;
}

const days = (done: Routine['done'] = []) =>
  Object.fromEntries(
    done.map((d) =>
      typeof d === 'string'
        ? [d, { t, fields: { count: 1 } }]
        : [d[0], { t, fields: { count: d[1].count ?? 0, skipped: d[1].skipped } }],
    ),
  );

function fields(r: Routine): HabitFields {
  return {
    name: 'Read',
    goal: { per: 'day', count: 1 },
    order: 'a0',
    startDate: r.startDate ?? '2026-09-01',
    deletedAt: null,
    ...(r.kind ? { kind: r.kind } : {}),
    ...(r.often ? { often: r.often } : {}),
  } as HabitFields;
}

/** A personal routine's records */
function records(r: Routine, settings?: Record<string, string>): LocalRecord[] {
  return [
    rec('h', { type: 'habit', schema: 4, t, fields: fields(r) }),
    rec('h-prefs', {
      type: 'habitPrefs',
      schema: 4,
      t,
      fields: { habit: 'h', reminders: r.reminders ?? [] },
    }),
    rec('h-log', {
      type: 'habitLog',
      schema: 4,
      t,
      fields: { habit: 'h', user: 'me', year: 2026, days: days(r.done) },
    }),
    ...(settings ? [rec('settings', { type: 'settings', schema: 4, t, fields: settings })] : []),
  ];
}

const routine = (r: Routine): ResolvedHabit => resolveHabits(records(r), 'me').get('h')!;

/** The days its streak reminders come on, over the next `n` days from `now` */
const reminderDays = (r: Routine | ResolvedHabit, n = 14, at = now) =>
  streakFireTimes('id' in r ? r : routine(r), ON, at, 1, n).map((d) => {
    expect([d.getHours(), d.getMinutes()]).toEqual([18, 0]);
    return localDay(d);
  });

const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('streakSettingOf', () => {
  it('is on at 18:00 for someone who never picked, and off only when turned off', () => {
    expect(streakSettingOf(null)).toEqual({ on: true, time: '18:00' });
    expect(streakSettingOf({ streakReminder: 'something newer' })).toEqual({
      on: true,
      time: '18:00',
    });
    expect(streakSettingOf({ streakReminder: 'off', streakReminderTime: '20:30' })).toEqual({
      on: false,
      time: '20:30',
    });
    expect(streakSetting(records({}, { streakReminderTime: '21:00' }))).toEqual({
      on: true,
      time: '21:00',
    });
  });
});

describe('streak reminders', () => {
  it('come every evening a daily routine with a streak is still open, as if kept until then', () => {
    // Done yesterday: a streak of 1 that ends tonight unless it's done.
    expect(reminderDays({ done: ['2026-10-19', '2026-10-20'] }, 3)).toEqual([
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
    ]);
    // Done today already: from tomorrow on.
    expect(reminderDays({ done: ['2026-10-20', today] }, 3)).toEqual(['2026-10-22', '2026-10-23']);
    // Skipped today (ill): the streak holds, nothing to remind of today.
    expect(reminderDays({ done: ['2026-10-20', [today, { skipped: true }]] }, 2)).toEqual([
      '2026-10-22',
    ]);
    // Half of an amount isn't done: it still reminds.
    const pages = routine({ done: ['2026-10-20', [today, { count: 0.5 }]] });
    expect(reminderDays(pages, 1)).toEqual([today]);
  });

  it('come for no routine without a streak going: new, or broken', () => {
    expect(reminderDays({})).toEqual([]);
    // Last done the day before yesterday: yesterday broke it.
    expect(reminderDays({ done: ['2026-10-18', '2026-10-19'] })).toEqual([]);
  });

  it('come only on its days for a routine on some weekdays', () => {
    // Mondays and Wednesdays (1, 3); done Monday the 19th
    const r = {
      often: { type: 'times', per: 'day', count: 1, days: [1, 3] },
      done: ['2026-10-19'],
    };
    expect(reminderDays(r as Routine, 8)).toEqual(['2026-10-21', '2026-10-26', '2026-10-28']);
  });

  it("come on the last day a week's goal can still be met, a time a day", () => {
    // Three times a week, last week met (12–18 Oct), this week once so far (Tuesday): two more
    // need Saturday and Sunday, so Saturday is the last day. Next week (kept until then): Friday.
    const r: Routine = {
      often: { type: 'times', per: 'week', count: 3 },
      done: ['2026-10-12', '2026-10-14', '2026-10-16', '2026-10-20'],
    };
    expect(reminderDays(r)).toEqual(['2026-10-24', '2026-10-30']);
    // Done on Saturday: Sunday is the last day for the third.
    const sat = new Date(2026, 9, 24, 19);
    expect(reminderDays({ ...r, done: [...r.done!, '2026-10-24'] }, 2, sat)).toEqual([
      '2026-10-25',
    ]);
    // Met this week already: next week's Friday.
    expect(reminderDays({ ...r, done: [...r.done!, '2026-10-19', today] })).toEqual(['2026-10-30']);
    // Can't be met any more (none this week by Saturday): the streak is lost, no "last day".
    const lost = { ...r, done: ['2026-10-12', '2026-10-14', '2026-10-16'] };
    expect(reminderDays(lost, 2, sat)).toEqual([]);
    // A skipped day lowers the goal by one: Sunday is then the last day.
    const ill = { ...r, done: [...r.done!, ['2026-10-21', { skipped: true }]] } as Routine;
    expect(reminderDays(ill, 5)).toEqual(['2026-10-25']);
  });

  it("come on a month's last days for a monthly goal", () => {
    const r: Routine = {
      often: { type: 'times', per: 'month', count: 2 },
      done: ['2026-09-10', '2026-09-20', '2026-10-05'],
    };
    // One more in October: its last day, the 31st (in reach from the 25th: ten days ahead).
    expect(reminderDays(r, 10, new Date(2026, 9, 25, 9))).toEqual(['2026-10-31']);
  });

  it('are worked out at most ten days ahead', () => {
    expect(reminderDays({ done: ['2026-10-20'] }, 35)).toHaveLength(10);
  });

  it('are worked out on the real today when the caller looks back (the Android snapshot)', () => {
    // Done on the 19th, missed the 20th: at 8:00 on the 21st the streak is gone. Looking back
    // 12 h (to the 20th, which counts as still open then) mustn't bring tonight's back.
    const h = routine({ done: ['2026-10-18', '2026-10-19'] });
    const at8 = new Date(2026, 9, 21, 8);
    const back = new Date(+at8 - 12 * 3_600_000);
    expect(habitTaggedTimes(h, back, 1, 2, ON, today)).toEqual([]);
    // Kept: tonight's comes, and nothing for the day looked back on.
    const kept = routine({ done: ['2026-10-19', '2026-10-20'] });
    expect(habitTaggedTimes(kept, back, 1, 2, ON, today).map((x) => localDay(x.at))).toEqual([
      today,
      '2026-10-22',
    ]);
  });

  it('tell a firing reminder whether it is the streak one, as things are when it fires', () => {
    const at18 = new Date(2026, 9, 21, 18);
    const going = routine({ done: ['2026-10-20'] });
    expect(isStreakReminder(going, at18, ON, today)).toBe(true);
    // Another time, another day, turned off, or the streak broken since the schedule was made
    expect(isStreakReminder(going, new Date(2026, 9, 21, 19), ON, today)).toBe(false);
    expect(isStreakReminder(going, at18, ON, '2026-10-22')).toBe(false);
    expect(isStreakReminder(going, at18, { on: false, time: '18:00' }, today)).toBe(false);
    expect(isStreakReminder(routine({ done: ['2026-10-19'] }), at18, ON, today)).toBe(false);
    // A week met (on another device) before its last day
    const week: Routine = {
      often: { type: 'times', per: 'week', count: 2 },
      done: ['2026-10-12', '2026-10-13', '2026-10-19', '2026-10-20'],
    };
    expect(isStreakReminder(routine(week), at18, ON, today)).toBe(false);
  });

  it('come on the due date of every N after done, and every N after it', () => {
    const r: Routine = {
      often: { type: 'every', n: 3, unit: 'day', from: 'done' },
      done: ['2026-10-16', '2026-10-19'],
    };
    // Due on the 22nd (3 days after the 19th), then the 25th, 28th
    expect(reminderDays(r, 8)).toEqual(['2026-10-22', '2026-10-25', '2026-10-28']);
    // Overdue: the streak has ended.
    expect(reminderDays({ ...r, done: ['2026-10-10', '2026-10-13'] }, 8)).toEqual([]);
  });

  it('come for no Avoid routine or chore', () => {
    expect(reminderDays({ kind: 'avoid', done: [] })).toEqual([]);
    expect(
      reminderDays({
        kind: 'chore',
        often: { type: 'every', n: 1, unit: 'day', from: 'done' },
        done: ['2026-10-20'],
      }),
    ).toEqual([]);
  });

  it('come at the time picked, and none when turned off', () => {
    const done = ['2026-10-20'];
    const at = (settings: Record<string, string>) =>
      reminderTimeline(records({ done }, settings), +now, +now + 86_400_000, +now)
        .filter((e) => e.source === 'streak')
        .map((e) => e.at);
    expect(at({ streakReminderTime: '20:30' })).toEqual([new Date(2026, 9, 21, 20, 30)]);
    expect(at({ streakReminder: 'off' })).toEqual([]);
    // Never picked: 18:00
    expect(
      reminderTimeline(records({ done }), +now, +now + 86_400_000, +now).map((e) => e.source),
    ).toEqual(['streak']);
  });

  it("go to the server's schedule and the tab's, and wait in the Reminders tool once fired", () => {
    const rs = records({ done: ['2026-10-20'] }, { overdueNudge: 'off' });
    expect(scheduledReminders(rs, +now).slice(0, 2)).toEqual([
      { space_id: 'me', item_id: 'h', fire_at: new Date(2026, 9, 21, 18).toISOString() },
      { space_id: 'me', item_id: 'h', fire_at: new Date(2026, 9, 22, 18).toISOString() },
    ]);
    // 19:00, still not done: tonight's fired and waits.
    const evening = +new Date(2026, 9, 21, 19);
    const fired = reminderTimeline(rs, evening - 86_400_000, evening, evening);
    expect(fired).toMatchObject([
      { id: 'h', type: 'habit', source: 'streak', occ: today, at: new Date(2026, 9, 21, 18) },
    ]);
    // Looked at right as it's due.
    const due = +new Date(2026, 9, 21, 18);
    expect(reminderTimeline(rs, due - 86_400_000, due, due)).toEqual(fired);
  });

  it("are one with the routine's own reminder at the same time", () => {
    const h = routine({ done: ['2026-10-20'], reminders: ['08:00', '18:00'] });
    const times = habitTaggedTimes(h, now, 1, 2, ON);
    expect(times.map((x) => [localDay(x.at), x.at.getHours(), x.source])).toEqual([
      [today, 18, 'streak'],
      ['2026-10-22', 8, 'habit'],
      ['2026-10-22', 18, 'streak'],
    ]);
    // Without the setting (callers that don't pass it): only its own.
    expect(habitTaggedTimes(h, now, 1, 2).map((x) => x.source)).toEqual([
      'habit',
      'habit',
      'habit',
    ]);
  });

  it('come for a routine in a list only to someone who checks it in themselves', () => {
    const parts = (logs: { user: string; done: string[] }[]) => ({
      id: 'h',
      spaceId: 'list',
      listId: 'list',
      fields: fields({}),
      prefs: null,
      logs: logs.map((l) => ({ habit: 'h', user: l.user, year: 2026, days: days(l.done) })),
    });
    const shared = parts([{ user: 'kai', done: ['2026-10-20'] }]);
    // Together: Kai's check-ins are the streak, but only Kai is reminded (not someone watching).
    expect(resolveHabit(shared as never, 'me').mine).toBe(false);
    expect(reminderDays(resolveHabit(shared as never, 'me'), 1)).toEqual([]);
    expect(reminderDays(resolveHabit(shared as never, 'kai'), 1)).toEqual([today]);
    const both = parts([
      { user: 'kai', done: ['2026-10-20'] },
      { user: 'me', done: ['2026-10-10'] },
    ]);
    expect(reminderDays(resolveHabit(both as never, 'me'), 1)).toEqual([today]);
  });

  it('come for no archived or deleted routine', () => {
    const h = routine({ done: ['2026-10-20'] });
    expect(reminderDays({ ...h, archivedAt: '2026-10-20T10:00:00Z' })).toEqual([]);
    expect(
      reminderDays({ ...h, fields: { ...h.fields, deletedAt: '2026-10-20T10:00:00Z' } }),
    ).toEqual([]);
  });

  it('streakEndsOn says nothing of days gone by', () => {
    const h = routine({ done: ['2026-10-19'] });
    expect(streakEndsOn(h, '2026-10-20', today)).toBe(false);
    expect(streakEndsOn(h, today, today)).toBe(false);
    expect(streakEndsOn(routine({ done: ['2026-10-20'] }), today, today)).toBe(true);
  });
});
