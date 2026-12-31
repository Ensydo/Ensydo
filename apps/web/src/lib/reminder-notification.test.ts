import { routineOf, type Payload, type ReminderPush, type ResolvedHabit } from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDate } from './dates';
import {
  habitToday,
  joinRoutines,
  reminderNotification,
  SNOOZE_MINUTES,
} from './reminder-notification';

const msg: ReminderPush = {
  type: 'reminder',
  userId: 'u1',
  spaceId: 's1',
  itemId: 'item-1',
  fireAt: '2026-10-29T09:00:00.000Z',
};

const item = (fields: Record<string, unknown>) =>
  ({ type: 'item', fields: { title: 'Call mum', ...fields } }) as unknown as Payload;
const habitPayload = (name: string) => ({ type: 'habit', fields: { name } }) as unknown as Payload;

const hhmm = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function resolved(count: number, target: number, extra: Partial<ResolvedHabit> = {}) {
  const goal = { per: 'day' as const, count: target };
  return {
    takesPart: true,
    // Its own reminder at the message's time (else it would read as the streak reminder's).
    reminders: [hhmm(new Date(msg.fireAt))],
    data: { goal, startDate: '2026-01-01', checkins: { [localDate()]: { count, skipped: false } } },
    ...extra,
  } as ResolvedHabit;
}

describe('reminderNotification', () => {
  afterEach(() => void vi.useRealTimers());

  it('shows a task’s title and why it reminds, with its list, with Done and Snooze', () => {
    const n = reminderNotification(
      msg,
      item({ start: { date: '2026-12-24', time: '18:00' } }),
      null,
      'Family',
    );
    expect(n?.title).toBe('Call mum');
    // The day and time it's for (reminder-text.test.ts has every case), then the list.
    expect(n?.options.body).toMatch(/^(24 Dec|Dec 24) at .+ · Family$/);
    expect(n?.options.tag).toBe('item-1');
    expect(n?.options.data).toBe(msg);
    expect((n?.options as { timestamp?: number }).timestamp).toBe(Date.parse(msg.fireAt));
    expect((n?.options as { actions: { action: string; title: string }[] }).actions).toEqual([
      { action: 'done', title: 'Done' },
      { action: 'snooze', title: `Snooze ${SNOOZE_MINUTES} min` },
    ]);
  });

  it('one that keeps asking says when it asked and asks again, with In an hour (BgjFBfdv)', () => {
    const day = localDate(new Date(msg.fireAt));
    const first = new Date(`${day}T08:00`);
    vi.useFakeTimers({ now: +first });
    const at = (minutes: number): ReminderPush => ({
      ...msg,
      fireAt: new Date(+first + minutes * 60_000).toISOString(),
    });
    const asking = (fields: Record<string, unknown> = {}) =>
      item({ start: { date: day, time: '08:00' }, reminders: [0], askEvery: 10, ...fields });
    const times = (s: unknown) => String(s).match(/\d?\d:\d\d/g);

    const one = reminderNotification(at(0), asking());
    expect(
      (one?.options as { actions: { action: string }[] }).actions.map((a) => a.action),
    ).toEqual(['done', 'later']);
    const two = reminderNotification(at(10), asking());
    expect(times(two?.options.body)?.map((t) => t.padStart(5, '0'))).toEqual([
      '08:00',
      '08:10',
      '08:20',
    ]);
    // Heard again, though it takes the first one's place.
    expect((two?.options as { renotify?: boolean }).renotify).toBe(true);
    expect(two?.options.tag).toBe(one?.options.tag);
    // The last one doesn't promise another.
    const last = reminderNotification(at(120), asking());
    expect(last?.options.body).toMatch(/^Asked 13 times since \d?\d:00( AM)?\.$/);

    // Put off, done or moved since this one was planned: nothing.
    const until = new Date(+first + 65 * 60_000).toISOString();
    expect(reminderNotification(at(10), asking({ snoozedUntil: until }))).toBeNull();
    expect(reminderNotification(at(10), asking({ completedAt: until }))).toBeNull();
    const moved = { date: day, time: '15:00' };
    expect(reminderNotification(at(10), asking({ start: moved }))).toBeNull();
  });

  it('of those that arrive at once after a sleep, only the newest shows (BgjFBfdv)', () => {
    const day = localDate(new Date(msg.fireAt));
    const first = new Date(`${day}T08:00`);
    const task = item({ start: { date: day, time: '08:00' }, reminders: [0], askEvery: 10 });
    vi.useFakeTimers({ now: +first + 32 * 60_000 });
    const shown = [0, 10, 20, 30].map((m) =>
      reminderNotification({ ...msg, fireAt: new Date(+first + m * 60_000).toISOString() }, task),
    );
    expect(shown.map((n) => !!n)).toEqual([false, false, false, true]);
  });

  it('shows a task without a title or due date as untitled, with no body', () => {
    const n = reminderNotification(msg, item({ title: '' }));
    expect(n?.title).toBe('Untitled task');
    expect(n?.options.body).toBe('');
  });

  it('shows a plain reminder without actions for a task not here yet', () => {
    for (const payload of [null, undefined]) {
      const n = reminderNotification(msg, payload);
      expect(n?.title).toBe('Reminder');
      expect(n?.options.body).toBe('Open Ensydo to see it.');
      expect((n?.options as { actions: unknown[] }).actions).toEqual([]);
    }
  });

  it('shows nothing for a task done or deleted since', () => {
    expect(reminderNotification(msg, item({ completedAt: '2026-10-29T08:00:00Z' }))).toBeNull();
    expect(reminderNotification(msg, item({ deletedAt: '2026-10-29T08:00:00Z' }))).toBeNull();
  });

  it('shows a habit with Done, and its count when the goal is more than once', () => {
    const once = reminderNotification(msg, habitPayload('Stretch'), resolved(0, 1));
    expect(once?.title).toBe('Stretch');
    expect(once?.options.body).toBe('Time for your routine');
    expect((once?.options as { actions: { action: string }[] }).actions).toEqual([
      { action: 'done', title: 'Done' },
    ]);
    expect(reminderNotification(msg, habitPayload(''), resolved(2, 8))).toMatchObject({
      title: 'Untitled task',
      options: { body: 'Routine · 2 of 8 today' },
    });
    // Without its check-ins yet: as if nothing was done.
    expect(reminderNotification(msg, habitPayload('Stretch'))?.title).toBe('Stretch');
  });

  it('says it’s the last day of the streak, as things are when it fires (wfDP03qW)', () => {
    // A daily routine done yesterday, not yet today, its own reminder in the morning; the streak
    // reminder (core's streak-reminder.ts) at 18:00 today.
    const yesterday = localDate(new Date(Date.now() - 86_400_000));
    const at18 = new Date();
    at18.setHours(18, 0, 0, 0);
    const evening = { ...msg, fireAt: at18.toISOString() };
    const goal = { per: 'day' as const, count: 1 };
    const going = (checkins: Record<string, { count: number; skipped: boolean }>) =>
      ({
        takesPart: true,
        mine: true,
        reminders: ['07:15'],
        archivedAt: null,
        fields: { name: 'Stretch', goal },
        routine: routineOf({ goal }),
        data: { goal, startDate: '2026-01-01', checkins, routine: routineOf({ goal }) },
      }) as unknown as ResolvedHabit;
    const kept = going({ [yesterday]: { count: 1, skipped: false } });
    const streak = { setting: { on: true, time: '18:00' }, weekStart: 1 as const };
    const body = (h: ResolvedHabit, s = streak) =>
      reminderNotification(evening, habitPayload('Stretch'), h, null, s)?.options.body;
    expect(body(kept)).toBe('Last day to keep your streak');
    // Broken since the schedule was made (yesterday missed), or turned off: nothing to say.
    expect(body(going({}))).toBeUndefined();
    expect(body(kept, { ...streak, setting: { on: false, time: '18:00' } })).toBeUndefined();
    // Its own time: the usual words, whatever the streak.
    expect(reminderNotification(msg, habitPayload('Stretch'), resolved(0, 1))?.options.body).toBe(
      'Time for your routine',
    );
  });

  it('shows nothing for a habit met, skipped or left today', () => {
    expect(reminderNotification(msg, habitPayload('Stretch'), resolved(1, 1))).toBeNull();
    expect(reminderNotification(msg, habitPayload('Stretch'), resolved(9, 8))).toBeNull();
    const skipped = resolved(0, 1);
    skipped.data.checkins[localDate()]!.skipped = true;
    expect(reminderNotification(msg, habitPayload('Stretch'), skipped)).toBeNull();
    expect(
      reminderNotification(msg, habitPayload('Stretch'), resolved(0, 1, { takesPart: false })),
    ).toBeNull();
  });
});

describe('joinRoutines', () => {
  const routine = (itemId: string, name: string, fireAt = msg.fireAt) =>
    reminderNotification({ ...msg, itemId, fireAt }, habitPayload(name), resolved(0, 1))!;
  const onScreen = (n: ReturnType<typeof routine>) => {
    const s = { data: n.options.data, closed: false, close: () => void (s.closed = true) };
    return s;
  };

  it('shows routines due in the same minute as one, their names as lines', () => {
    const water = onScreen(routine('h1', 'Water'));
    const task = onScreen(reminderNotification(msg, item({}))!);
    const { shown, close } = joinRoutines(routine('h2', 'Stretch'), [water, task]);
    expect(shown.title).toBe('2 routines to do');
    expect(shown.options.body).toBe('Water\nStretch');
    expect((shown.options as { actions: unknown[] }).actions).toEqual([]);
    expect(close).toEqual([water]);

    // A third joins the joint one.
    const joint = { data: shown.options.data, close: () => {} };
    const third = joinRoutines(routine('h3', 'Read'), [joint]);
    expect(third.shown.title).toBe('3 routines to do');
    expect(third.shown.options.body).toBe('Water\nStretch\nRead');
    expect(third.shown.options.tag).toBe(shown.options.tag);
  });

  it('leaves a routine alone in its minute, and tasks, as they are', () => {
    const other = onScreen(routine('h1', 'Water', '2026-10-29T08:00:00.000Z'));
    const alone = routine('h2', 'Stretch');
    expect(joinRoutines(alone, [other])).toEqual({ shown: alone, close: [] });
    const task = reminderNotification(msg, item({}))!;
    expect(joinRoutines(task, [onScreen(routine('h1', 'Water'))]).shown).toBe(task);
  });
});

describe('habitToday', () => {
  it('reads today’s check-ins and the day’s goal', () => {
    expect(habitToday(resolved(3, 5))).toEqual({ count: 3, target: 5, skipped: false });
    const none = resolved(0, 1);
    none.data.checkins = {};
    expect(habitToday(none)).toEqual({ count: 0, target: 1, skipped: false });
    // A weekly goal's day is done with one.
    none.data.goal = { per: 'week', count: 4 };
    expect(habitToday(none).target).toBe(1);
  });
});
