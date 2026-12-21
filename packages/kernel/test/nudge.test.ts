import { describe, expect, it } from 'vitest';
import { deriveReminderKey } from '@ensydo/kernel';
import {
  NUDGE_ITEM,
  nudgeSettingOf,
  nudgeTimes,
  nudges,
  overdueOn,
  watchedLists,
} from '@ensydo/kernel';
import type { NudgeSetting } from '../src/types/nudge';
import {
  concernsReminders,
  findReminder,
  reminderSchedule,
  scheduledReminders,
} from '@ensydo/kernel';
import type { HabitFields, ItemFields } from '../src/types/schema';
import type { LocalRecord } from '../src/types/sync/storage';

const t = '00000000100aa';

function rec(id: string, spaceId: string, payload: LocalRecord['payload']): LocalRecord {
  return {
    id,
    spaceId,
    keyId: 'k',
    payload,
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

function task(id: string, extra: Partial<ItemFields> = {}, list = 'list'): LocalRecord {
  const fields = {
    kind: 'task',
    title: id,
    body: '',
    completedAt: null,
    order: 'a0',
    deletedAt: null,
    ...extra,
  } as ItemFields;
  return rec(id, list, { type: 'item', schema: 4, t, fields });
}

function list(id: string, extra: Record<string, unknown> = {}): LocalRecord {
  return rec(id, id, {
    type: 'list',
    schema: 4,
    t,
    fields: { name: id, order: 'a0', deletedAt: null, ...extra },
  } as never);
}

function settings(fields: Record<string, unknown>): LocalRecord {
  return rec('settings', 'me', { type: 'settings', schema: 4, t, fields } as never);
}

/** A personal routine's records: the habit, its habitPrefs and a habitLog with its check-ins */
function routine(
  id: string,
  extra: Partial<Record<keyof HabitFields, unknown>>,
  checkins: Record<string, { count: number }> = {},
): LocalRecord[] {
  const fields = {
    name: id,
    icon: null,
    color: null,
    goal: { per: 'day', count: 1 },
    order: 'a0',
    startDate: '2026-10-01',
    deletedAt: null,
    ...extra,
  };
  const days = Object.fromEntries(Object.entries(checkins).map(([d, c]) => [d, { t, fields: c }]));
  return [
    rec(id, 'me', { type: 'habit', schema: 4, t, fields } as never),
    rec(`${id}-prefs`, 'me', {
      type: 'habitPrefs',
      schema: 4,
      t,
      fields: { habit: id, reminders: [], archivedAt: null },
    } as never),
    rec(`${id}-log`, 'me', {
      type: 'habitLog',
      schema: 4,
      t,
      fields: { habit: id, user: 'me', year: 2026, days },
    } as never),
  ];
}

const due = (date: string) => ({ date, time: null });
const ids = (o: { id: string }[]) => o.map((x) => x.id);
const day = (d: Date) =>
  `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

describe('overdue tasks', () => {
  it("are open tasks started on an earlier day or past their deadline, as Today's Overdue", () => {
    const records = [
      list('list'),
      task('started', { start: due('2026-10-14') }),
      task('deadline', { start: due('2026-10-20'), deadline: due('2026-10-12') }),
      task('today', { start: due('2026-10-15') }),
      task('later', { start: due('2026-10-16') }),
      task('undated'),
      task('done', { start: due('2026-10-01'), completedAt: '2026-10-02T10:00:00Z' }),
      task('deleted', { start: due('2026-10-01'), deletedAt: '2026-10-02T10:00:00Z' }),
      task('note', { kind: 'note', start: due('2026-10-01') } as Partial<ItemFields>),
    ];
    const o = overdueOn(records, '2026-10-15');
    // The oldest first
    expect(ids(o.tasks)).toEqual(['deadline', 'started']);
    expect(o.tasks[0]!.since).toBe('2026-10-12');
    expect(o.routines).toEqual([]);
  });

  it('put the oldest first (then higher priority), and leave out archived and trashed lists', () => {
    const records = [
      list('list'),
      list('archived', { archivedAt: '2026-10-01T00:00:00Z' }),
      list('trashed', { deletedAt: '2026-10-01T00:00:00Z' }),
      task('old', { start: due('2026-10-01') }),
      task('newer', { start: due('2026-10-10') }),
      task('urgent', { start: due('2026-10-10'), priority: 3 }),
      task('a', { start: due('2026-10-01') }, 'archived'),
      task('t', { start: due('2026-10-01') }, 'trashed'),
    ];
    expect(ids(overdueOn(records, '2026-10-15').tasks)).toEqual(['old', 'urgent', 'newer']);
  });
});

describe('routines behind', () => {
  const chore = { kind: 'chore', often: { type: 'every', n: 1, unit: 'week', from: 'done' } };

  it('a chore past its due date, by how many days', () => {
    // Done Tuesday 13 Oct: due Tuesday 20.
    const records = routine('vacuum', chore, { '2026-10-13': { count: 1 } });
    expect(overdueOn(records, '2026-10-20').routines).toEqual([]);
    expect(overdueOn(records, '2026-10-24').routines).toEqual([
      { id: 'vacuum', spaceId: 'me', name: 'vacuum', why: 'due', days: 4 },
    ]);
  });

  it("a shared chore only when it's this user's turn, or anyone's", () => {
    const shared = (who: object) =>
      [
        ...routine('dishes', { ...chore, who }, { '2026-10-13': { count: 1 } }),
        settings({}),
        list('shared'),
      ].map((r) =>
        r.payload?.type === 'habit' || r.payload?.type === 'habitLog'
          ? { ...r, spaceId: 'shared' }
          : r,
      );
    const behindOn = (who: object) => ids(overdueOn(shared(who), '2026-10-24').routines);
    expect(behindOn({ mode: 'anyone' })).toEqual(['dishes']);
    expect(behindOn({ mode: 'one', person: 'me' })).toEqual(['dishes']);
    expect(behindOn({ mode: 'one', person: 'bob' })).toEqual([]);
  });

  it('a chore on a schedule whose last due day was missed', () => {
    const onMondays = {
      kind: 'chore',
      often: { type: 'times', per: 'day', count: 1, days: [1] },
    };
    // Monday 12 Oct done, Monday 19 missed: from Tuesday 20 on, due since the 19th.
    const records = routine('bins', onMondays, { '2026-10-12': { count: 1 } });
    expect(overdueOn(records, '2026-10-19').routines).toEqual([]);
    expect(overdueOn(records, '2026-10-22').routines).toMatchObject([{ why: 'due', days: 3 }]);
  });

  it('a Do routine with its last 3 due days missed in a row (days it isn’t due skipped)', () => {
    // Mondays, Wednesdays, Fridays; done Friday 9 Oct.
    const mwf = { goal: { per: 'day', count: 1, days: [1, 3, 5] } };
    const records = routine('run', mwf, { '2026-10-09': { count: 1 } });
    // Missed Mon 12 and Wed 14: two.
    expect(overdueOn(records, '2026-10-15').routines).toEqual([]);
    // Fri 16 too: three in a row, by Saturday.
    expect(overdueOn(records, '2026-10-17').routines).toEqual([
      { id: 'run', spaceId: 'me', name: 'run', why: 'missed', days: 3 },
    ]);
    // A check-in (or a partial one) ends the run.
    const partial = routine('run', mwf, { '2026-10-14': { count: 1 } });
    expect(overdueOn(partial, '2026-10-17').routines).toEqual([]);
  });

  it('never in a list this user only watches (6p0xZrPZ): someone else’s routine', () => {
    // A Together chore in Bob's list, and an overdue task there: the watcher's to see, not to do.
    const inList = [
      ...routine('walk', chore, { '2026-10-13': { count: 1 } }),
      task('late', { start: due('2026-10-14') }, 'bobs'),
      settings({}),
      list('bobs'),
    ].map((r) =>
      r.payload?.type === 'habit' || r.payload?.type === 'habitLog' ? { ...r, spaceId: 'bobs' } : r,
    );
    const watched = watchedLists([
      { id: 'bobs', kind: 'list', role: 'viewer' },
      { id: 'mine', kind: 'list', role: 'editor' },
    ]);
    expect([...watched]).toEqual(['bobs']);
    // Doing it too (an editor): behind and overdue.
    expect(ids(overdueOn(inList, '2026-10-24').routines)).toEqual(['walk']);
    expect(ids(overdueOn(inList, '2026-10-24').tasks)).toEqual(['late']);
    // Only watching: nothing, and so no nudge either.
    expect(overdueOn(inList, '2026-10-24', 1, watched)).toEqual({ tasks: [], routines: [] });
    const now = +new Date(2026, 9, 23, 12, 0);
    expect(nudgeTimes(inList, now, 1, 5).length).toBeGreaterThan(0);
    expect(nudgeTimes(inList, now, 1, 5, undefined, watched)).toEqual([]);
    expect(nudges(inList, now, 1, 5, undefined, watched)).toEqual([]);
    expect(
      scheduledReminders(inList, now, undefined, 1, [], watched).filter(
        (r) => r.item_id === NUDGE_ITEM,
      ),
    ).toEqual([]);
  });

  it('never weekly goals, Avoid routines, archived or deleted ones', () => {
    const records = [
      ...routine('weekly', { goal: { per: 'week', count: 3 } }),
      ...routine('avoid', { kind: 'avoid', often: { type: 'times', per: 'day', count: 0 } }),
      ...routine('deleted', { deletedAt: '2026-10-02T00:00:00Z' }),
    ];
    expect(overdueOn(records, '2026-10-20').routines).toEqual([]);
  });
});

describe('the nudge', () => {
  // Thursday 15 Oct 2026, 12:00 local
  const now = +new Date(2026, 9, 15, 12, 0);
  const overdue = [list('list'), task('late', { start: due('2026-10-14') })];
  const at = (s: Partial<NudgeSetting>, records = overdue, days = 5) =>
    nudgeTimes(records, now, 1, days, { days: 'daily', time: '09:00', ...s }).map((n) => day(n.at));

  it('comes every morning at its time, from tomorrow when today’s is past', () => {
    expect(at({})).toEqual(['16 9:00', '17 9:00', '18 9:00', '19 9:00']);
    expect(at({ time: '18:30' })).toEqual([
      '15 18:30',
      '16 18:30',
      '17 18:30',
      '18 18:30',
      '19 18:30',
    ]);
  });

  it('on weekdays skips Saturday and Sunday; off never comes', () => {
    expect(at({ days: 'weekdays' })).toEqual(['16 9:00', '19 9:00']);
    expect(at({ days: 'off' })).toEqual([]);
  });

  it('only on mornings with something overdue', () => {
    expect(at({}, [list('list'), task('fine', { start: due('2026-10-15') })])).toEqual([
      // Started today: overdue from tomorrow morning on.
      '16 9:00',
      '17 9:00',
      '18 9:00',
      '19 9:00',
    ]);
    expect(at({}, [list('list'), task('soon', { start: due('2026-10-17') })])).toEqual([
      '18 9:00',
      '19 9:00',
    ]);
    expect(at({}, [list('list'), task('undated')])).toEqual([]);
  });

  it('says what’s overdue each morning, as if nothing were done until then', () => {
    const records = [
      list('list'),
      task('late', { start: due('2026-10-14') }),
      task('tomorrow', { start: due('2026-10-16') }),
    ];
    const out = nudges(records, now, 1, 3, { days: 'daily', time: '09:00' });
    expect(out.map((n) => [n.date, ids(n.overdue.tasks)])).toEqual([
      ['2026-10-16', ['late']],
      ['2026-10-17', ['late', 'tomorrow']],
    ]);
  });

  it('follows the synced setting, every day at 9:00 by default', () => {
    expect(nudgeSettingOf(null)).toEqual({ days: 'daily', time: '09:00' });
    expect(nudgeSettingOf({ overdueNudge: 'someday-new' })).toEqual({
      days: 'daily',
      time: '09:00',
    });
    const off = [...overdue, settings({ overdueNudge: 'off' })];
    expect(nudgeTimes(off, now, 1, 5)).toEqual([]);
    const evenings = [
      ...overdue,
      settings({ overdueNudge: 'weekdays', overdueNudgeTime: '18:00' }),
    ];
    expect(nudgeTimes(evenings, now, 1, 2).map((n) => day(n.at))).toEqual(['15 18:00', '16 18:00']);
  });

  it('is in the schedule as its own item, and its token is found again', async () => {
    const out = scheduledReminders(overdue, now);
    expect(out).toHaveLength(35 - 1);
    expect(out[0]).toEqual({
      space_id: '',
      item_id: NUDGE_ITEM,
      fire_at: new Date(2026, 9, 16, 9, 0).toISOString(),
    });
    const key = await deriveReminderKey(new Uint8Array(32).fill(7));
    const [first] = await reminderSchedule(overdue, key, now);
    expect(await findReminder(overdue, key, first!.token, first!.fire_at)).toEqual({
      spaceId: '',
      itemId: NUDGE_ITEM,
    });
  });

  it('works out the same from the records reminders keep (the view’s reminderRecords)', () => {
    const records = [
      list('list'),
      list('archived', { archivedAt: '2026-10-01T00:00:00Z' }),
      task('late', { start: due('2026-10-14') }),
      task('a', { start: due('2026-10-01') }, 'archived'),
      task('undated'),
      settings({ overdueNudge: 'weekdays' }),
      ...routine('run', {}, {}),
    ];
    const kept = records.filter(concernsReminders);
    expect(kept.length).toBeLessThan(records.length);
    expect(nudges(kept, now, 1, 7)).toEqual(nudges(records, now, 1, 7));
  });
});
