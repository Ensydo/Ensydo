import { describe, expect, it } from 'vitest';
import { dayState, habitStats, mergeDays, shiftDate } from '@ensydo/kernel';
import type { HabitData, HabitDays } from '../src/types/habits';
import {
  addInterval,
  addMonths,
  credits,
  defaultStep,
  hoursMinutes,
  dayProgress,
  dueIn,
  goalFor,
  isDueOn,
  lastBy,
  nextDueDate,
  ONCE,
  periodOf,
  periodProgress,
  placeAt,
  routineDayState,
  routineOf,
  routineStats,
  turnOf,
} from '@ensydo/kernel';
import type { HabitOften, Routine, RoutineTrack } from '../src/types/routines';
import type { HabitAmount, HabitGoal } from '../src/types/schema';

const days = (map: Record<string, number | 'skip'>): HabitDays =>
  Object.fromEntries(
    Object.entries(map).map(([d, c]) => [
      d,
      c === 'skip' ? { count: 0, skipped: true } : { count: c, skipped: false },
    ]),
  );

const track = (
  routine: Partial<Routine> & { often: HabitOften },
  map: Record<string, number | 'skip'>,
  startDate = '2026-10-01',
): RoutineTrack => ({
  goal: { per: 'day', count: 1 },
  startDate,
  checkins: days(map),
  routine: { kind: 'build', amount: ONCE, who: null, ...routine },
});

const daily = (count = 1, extra: Partial<HabitOften & { type: 'times' }> = {}): HabitOften => ({
  type: 'times',
  per: 'day',
  count,
  ...extra,
});

describe('routineOf', () => {
  it('reads an old habit as a Do routine of its goal, once, nobody', () => {
    const goal: HabitGoal = { per: 'day', count: 2, days: [1, 3, 5] };
    expect(routineOf({ goal })).toEqual({
      kind: 'build',
      often: { type: 'times', per: 'day', count: 2, days: [1, 3, 5] },
      amount: ONCE,
      who: null,
    });
    expect(routineOf({ goal: { per: 'week', count: 3 } }).often).toEqual({
      type: 'times',
      per: 'week',
      count: 3,
    });
  });

  it('takes defaults for what a newer client wrote that it doesn’t know', () => {
    const goal: HabitGoal = { per: 'week', count: 2 };
    const r = routineOf({
      goal,
      kind: 'someday',
      often: { type: 'fortnightly-ish', n: 3 },
      who: { mode: 'rota' },
    });
    expect(r).toEqual({
      kind: 'build',
      often: { type: 'times', per: 'week', count: 2 },
      amount: ONCE,
      who: null,
    });
    // A chore with an unknown Who mode: anyone.
    expect(routineOf({ goal, kind: 'chore', who: { mode: 'rota' } }).who).toEqual({
      mode: 'anyone',
    });
  });

  it('a period or a person it can’t read leaves the goal and anyone, not a routine that’s never due', () => {
    const goal: HabitGoal = { per: 'week', count: 2 };
    const often = (o: unknown) => routineOf({ goal, often: o as HabitOften }).often;
    const byGoal = { type: 'times', per: 'week', count: 2 };
    expect(often({ type: 'times', per: 'season', count: 3 })).toEqual(byGoal);
    expect(often({ type: 'every', n: 2, unit: 'season', from: 'done' })).toEqual(byGoal);
    expect(often({ type: 'on-weekends', per: 'day', count: 3 })).toEqual(byGoal);
    expect(often({ type: 'after-rain', unit: 'day', n: 3 })).toEqual(byGoal);
    // One person's chore without the person: anyone may do it.
    expect(routineOf({ goal, kind: 'chore', who: { mode: 'one' } }).who).toEqual({
      mode: 'anyone',
    });
  });

  it('puts right what a kind can’t have', () => {
    const goal: HabitGoal = { per: 'day', count: 1 };
    // A chore keeps any how often a Do routine can have (on schedule, on weekdays, N a week);
    // like Do, at least once.
    const onSchedule: HabitOften = { type: 'every', n: 2, unit: 'week', from: 'schedule' };
    expect(routineOf({ goal, kind: 'chore', often: onSchedule }).often).toEqual(onSchedule);
    const tueFri: HabitOften = { type: 'times', per: 'day', count: 1, days: [2, 5] };
    expect(routineOf({ goal, kind: 'chore', often: tueFri }).often).toEqual(tueFri);
    expect(
      routineOf({ goal, kind: 'chore', often: { type: 'times', per: 'week', count: 0 } }).often,
    ).toEqual({ type: 'times', per: 'week', count: 1 });
    // Avoid is a limit of times; weekdays mean nothing for it.
    expect(
      routineOf({ goal, kind: 'avoid', often: { type: 'every', n: 2, unit: 'day' } }).often,
    ).toEqual({ type: 'times', per: 'day', count: 0 });
    expect(
      routineOf({ goal, kind: 'avoid', often: { type: 'times', per: 'day', count: 1, days: [1] } })
        .often,
    ).toEqual({ type: 'times', per: 'day', count: 1 });
    // Do needs at least once.
    expect(
      routineOf({ goal, often: { type: 'times', per: 'week', count: 0 } }).often,
    ).toMatchObject({
      count: 1,
    });
    // Only chores have a Who.
    expect(routineOf({ goal, kind: 'build', who: { mode: 'anyone' } }).who).toBeNull();
  });

  it('lets a goal an older client changed after `often` win (Do only)', () => {
    const goal: HabitGoal = { per: 'day', count: 3 };
    const often = { type: 'times', per: 'month', count: 10 };
    const newer = { t: '2', ts: { goal: '3' } };
    const older = { t: '2', ts: { often: '3' } };
    expect(routineOf({ goal, often }, newer).often).toEqual(oftenDaily(3));
    expect(routineOf({ goal, often }, older).often).toEqual({
      type: 'times',
      per: 'month',
      count: 10,
    });
    // Written together (one `t`): `often`.
    expect(routineOf({ goal, often }, { t: '2' }).often).toMatchObject({ per: 'month' });
    // An Avoid routine's goal is only a stand-in for older clients.
    expect(
      routineOf({ goal, kind: 'avoid', often: { type: 'times', per: 'week', count: 2 } }, newer)
        .often,
    ).toEqual({ type: 'times', per: 'week', count: 2 });
  });
});

const oftenDaily = (count: number) => ({ type: 'times', per: 'day', count });

describe('goalFor (what older clients see)', () => {
  it('keeps goals the old shape has and comes close for the others', () => {
    expect(goalFor('build', daily(2, { days: [1, 2, 3, 4, 5] }))).toEqual({
      per: 'day',
      count: 2,
      days: [1, 2, 3, 4, 5],
    });
    expect(goalFor('build', { type: 'times', per: 'week', count: 3 })).toEqual({
      per: 'week',
      count: 3,
    });
    expect(goalFor('build', { type: 'times', per: 'month', count: 8 })).toEqual({
      per: 'week',
      count: 2,
    });
    expect(goalFor('build', { type: 'times', per: 'month', count: 1 })).toEqual({
      per: 'week',
      count: 1,
    });
    expect(goalFor('build', { type: 'every', n: 1, unit: 'day', from: 'schedule' })).toEqual({
      per: 'day',
      count: 1,
    });
    expect(goalFor('build', { type: 'every', n: 3, unit: 'day', from: 'done' })).toEqual({
      per: 'week',
      count: 1,
    });
    expect(goalFor('avoid', { type: 'times', per: 'day', count: 0 })).toEqual({
      per: 'day',
      count: 1,
    });
    expect(goalFor('chore', { type: 'every', n: 2, unit: 'week', from: 'done' })).toEqual({
      per: 'week',
      count: 1,
    });
  });
});

describe('Do routines of old goals behave as before', () => {
  // Random tracks of daily and weekly goals: the new functions say what dayState and
  // habitStats say, for every day and both week starts.
  const goals: HabitGoal[] = [
    { per: 'day', count: 1 },
    { per: 'day', count: 2 },
    { per: 'day', count: 1, days: [1, 3, 5] },
    { per: 'day', count: 3, days: [0, 6] },
    { per: 'week', count: 1 },
    { per: 'week', count: 3 },
  ];
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (const [g, goal] of goals.entries())
    it(`goal ${g}: ${JSON.stringify(goal)}`, () => {
      for (let round = 0; round < 15; round++) {
        const startDate = shiftDate('2026-09-01', Math.floor(rnd() * 30));
        const checkins: HabitDays = {};
        for (let i = 0; i < 80; i++) {
          const r = rnd();
          const date = shiftDate('2026-08-25', i);
          if (r < 0.5) checkins[date] = { count: 1 + Math.floor(rnd() * 3), skipped: false };
          else if (r < 0.58) checkins[date] = { count: 0, skipped: true };
        }
        const old: HabitData = { goal, startDate, checkins };
        const now: RoutineTrack = { ...old, routine: routineOf({ goal }) };
        const today = shiftDate('2026-10-01', Math.floor(rnd() * 40));
        for (let i = -40; i < 5; i++) {
          const d = shiftDate(today, i);
          const before = dayState(old, d, today);
          expect(routineDayState(now, d, today), `${d} of ${today}`).toBe(before);
        }
        for (const ws of [0, 1] as const) {
          const a = habitStats(old, today, ws);
          const b = routineStats(now, today, ws);
          expect({ streak: b.streak, best: b.best, unit: b.unit, total: b.total }).toEqual({
            streak: a.streak,
            best: a.best,
            unit: a.unit,
            total: a.total,
          });
        }
      }
    });

  it('without a routine (an unresolved track), reads the goal', () => {
    const old: HabitData = {
      goal: { per: 'day', count: 2 },
      startDate: '2026-10-01',
      checkins: days({ '2026-10-02': 2 }),
    };
    expect(routineDayState(old, '2026-10-02', '2026-10-03')).toBe('done');
    expect(dayProgress(old, '2026-10-02')).toEqual({ amount: 2, need: 2, fraction: 1 });
  });
});

describe('periods', () => {
  it('days, weeks (either start) and months', () => {
    const d = track({ often: daily() }, {});
    expect(periodOf(d, '2026-10-15')).toEqual({ start: '2026-10-15', end: '2026-10-15' });
    const w = track({ often: { type: 'times', per: 'week', count: 2 } }, {});
    expect(periodOf(w, '2026-10-15')).toEqual({ start: '2026-10-12', end: '2026-10-18' });
    expect(periodOf(w, '2026-10-15', 0)).toEqual({ start: '2026-10-11', end: '2026-10-17' });
    const m = track({ often: { type: 'times', per: 'month', count: 4 } }, {});
    expect(periodOf(m, '2026-02-10')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(periodOf(m, '2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
  });

  it('every N days, weeks or months on schedule: blocks from the start', () => {
    const every3 = track(
      { often: { type: 'every', n: 3, unit: 'day', from: 'schedule' } },
      {},
      '2026-10-01',
    );
    expect(periodOf(every3, '2026-10-01')).toEqual({ start: '2026-10-01', end: '2026-10-03' });
    expect(periodOf(every3, '2026-10-05')).toEqual({ start: '2026-10-04', end: '2026-10-06' });
    // A start on a Thursday: two-week blocks from its week's Monday.
    const every2w = track(
      { often: { type: 'every', n: 2, unit: 'week', from: 'schedule' } },
      {},
      '2026-10-01',
    );
    expect(periodOf(every2w, '2026-10-01')).toEqual({ start: '2026-09-28', end: '2026-10-11' });
    expect(periodOf(every2w, '2026-10-13')).toEqual({ start: '2026-10-12', end: '2026-10-25' });
    const every2m = track(
      { often: { type: 'every', n: 2, unit: 'month', from: 'schedule' } },
      {},
      '2026-11-20',
    );
    expect(periodOf(every2m, '2027-01-05')).toEqual({ start: '2027-01-01', end: '2027-02-28' });
    expect(periodOf(every2m, '2026-12-31')).toEqual({ start: '2026-11-01', end: '2026-12-31' });
    // After it's done: no periods.
    expect(
      periodOf(
        track({ often: { type: 'every', n: 3, unit: 'day', from: 'done' } }, {}),
        '2026-10-05',
      ),
    ).toBeNull();
  });

  it('months step to the same day or the month’s last', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-01-31', 13)).toBe('2027-02-28');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });
});

describe('Do: goal shapes', () => {
  const today = '2026-10-31';

  it('N times a month: a streak of months; days count as done once', () => {
    const t = track(
      { often: { type: 'times', per: 'month', count: 3 } },
      { '2026-08-03': 1, '2026-08-20': 2, '2026-09-01': 1, '2026-09-02': 1, '2026-10-05': 1 },
      '2026-08-01',
    );
    // August: 3, September: 2 (missed), October: 1 so far (still going).
    expect(periodProgress(t, '2026-08-15')).toMatchObject({ times: 3, need: 3, met: true });
    expect(routineStats(t, today)).toMatchObject({ streak: 0, best: 1, unit: 'month' });
    expect(routineDayState(t, '2026-08-20', today)).toBe('done');
    expect(routineDayState(t, '2026-08-21', today)).toBe('none');
    // Due every day of the month until it's met by the days before.
    expect(isDueOn(t, '2026-10-20')).toBe(true);
    expect(isDueOn(t, '2026-08-20')).toBe(true);
    expect(isDueOn(t, '2026-08-21')).toBe(false);
  });

  it('on weekdays', () => {
    const t = track(
      { often: daily(1, { days: [1, 2, 3, 4, 5] }) },
      { '2026-10-30': 1 },
      '2026-10-26',
    );
    expect(isDueOn(t, '2026-10-31')).toBe(false); // Saturday
    expect(isDueOn(t, '2026-10-30')).toBe(true);
    expect(routineDayState(t, '2026-10-29', today)).toBe('missed');
    expect(routineDayState(t, '2026-10-31', today)).toBe('off');
    expect(routineStats(t, today)).toMatchObject({ streak: 1, unit: 'day' });
  });

  it('every N days on schedule: once in each block', () => {
    const t = track(
      { often: { type: 'every', n: 3, unit: 'day', from: 'schedule' } },
      { '2026-10-02': 1, '2026-10-04': 1, '2026-10-12': 1 },
      '2026-10-01',
    );
    // Blocks 1–3 ✓, 4–6 ✓, 7–9 ✗, 10–12 ✓, 13–15 (today's, open).
    expect(routineStats(t, '2026-10-14')).toMatchObject({ streak: 1, best: 2, unit: 'interval' });
    expect(isDueOn(t, '2026-10-13')).toBe(true);
    expect(isDueOn(t, '2026-10-05')).toBe(false); // met on the 4th
    const weekly = track({ often: { type: 'every', n: 1, unit: 'week', from: 'schedule' } }, {});
    expect(routineStats(weekly, today).unit).toBe('week');
  });

  it('every N days after it’s done ("every few days")', () => {
    const t = track(
      { often: { type: 'every', n: 3, unit: 'day', from: 'done' } },
      { '2026-10-01': 1, '2026-10-04': 1, '2026-10-06': 1, '2026-10-12': 1 },
      '2026-10-01',
    );
    expect(nextDueDate(t)).toBe('2026-10-15');
    expect(dueIn(t, '2026-10-13')).toBe(2);
    // Due on the 9th (6th + 3), done on the 12th: missed the 10th and 11th.
    expect(routineDayState(t, '2026-10-08', '2026-10-13')).toBe('off');
    expect(routineDayState(t, '2026-10-09', '2026-10-13')).toBe('missed');
    expect(routineDayState(t, '2026-10-12', '2026-10-13')).toBe('done');
    expect(isDueOn(t, '2026-10-12')).toBe(true);
    expect(isDueOn(t, '2026-10-13')).toBe(false);
    // On time: 1st, 4th, 6th; late: 12th starts again.
    expect(routineStats(t, '2026-10-13')).toMatchObject({
      streak: 1,
      best: 3,
      unit: 'time',
      onTime: { count: 3, of: 4 },
    });
    // Due today (the 15th) still counts; overdue ends it.
    expect(routineStats(t, '2026-10-15').streak).toBe(1);
    expect(routineStats(t, '2026-10-16').streak).toBe(0);
    expect(routineDayState(t, '2026-10-16', '2026-10-16')).toBe('open');
  });
});

describe('skipped days (Do)', () => {
  it('every N after done: a skipped day starts the count again, so the streak goes on', () => {
    const t = track(
      { often: { type: 'every', n: 3, unit: 'day', from: 'done' } },
      // Done the 1st (due the 4th), ill on the 4th (due the 7th), done the 6th: on time.
      { '2026-11-01': 1, '2026-11-04': 'skip', '2026-11-06': 1 },
      '2026-11-01',
    );
    expect(routineDayState(t, '2026-11-04', '2026-11-08')).toBe('skipped');
    expect(routineDayState(t, '2026-11-05', '2026-11-08')).toBe('off');
    expect(routineStats(t, '2026-11-08')).toMatchObject({ streak: 2, onTime: { count: 2, of: 2 } });
    expect(nextDueDate(t)).toBe('2026-11-09');
  });

  it('every N after done: a day ticked and taken back leaves the count and the next day as they were', () => {
    const often: HabitOften = { type: 'every', n: 3, unit: 'day', from: 'done' };
    const taken = track({ often }, { '2026-11-01': 1, '2026-11-03': 0, '2026-11-05': 1 });
    // Due on the 4th, done on the 5th: late, whatever was ticked by mistake on the 3rd.
    expect(routineStats(taken, '2026-11-06').onTime).toEqual({ count: 1, of: 2 });
    const open = track({ often }, { '2026-11-01': 1, '2026-11-03': 0 });
    expect(nextDueDate(open)).toBe('2026-11-04');
  });

  it('every N after done: a day skipped too late doesn’t make the next time one on time', () => {
    const t = track(
      { often: { type: 'every', n: 3, unit: 'day', from: 'done' } },
      // Due the 4th, skipped only on the 6th, done the 8th.
      { '2026-11-01': 1, '2026-11-06': 'skip', '2026-11-08': 1 },
    );
    expect(routineStats(t, '2026-11-08')).toMatchObject({ onTime: { count: 1, of: 2 } });
  });

  it('every N on schedule: one skipped day doesn’t pass a block, skipping all of it does', () => {
    const t = track(
      { often: { type: 'every', n: 2, unit: 'day', from: 'schedule' } },
      { '2026-11-01': 1, '2026-11-03': 'skip', '2026-11-05': 'skip', '2026-11-06': 'skip' },
      '2026-11-01',
    );
    expect(periodProgress(t, '2026-11-03')).toMatchObject({ need: 1, met: false });
    expect(periodProgress(t, '2026-11-05')).toMatchObject({ need: 0, met: true });
    // Blocks 1–2 ✓, 3–4 ✗, 5–6 skipped ✓, 7–8 (now).
    expect(routineStats(t, '2026-11-07')).toMatchObject({ streak: 1, best: 1 });
  });
});

describe('amount helpers', () => {
  it('steps per unit, minutes as time, intervals', () => {
    expect(defaultStep('pages')).toBe(5);
    expect(defaultStep('ml')).toBe(250);
    expect(defaultStep('times')).toBe(1);
    expect(defaultStep('push-ups')).toBe(1);
    expect(hoursMinutes(90)).toEqual({ h: 1, m: 30 });
    expect(addInterval('2026-11-26', 2, 'day')).toBe('2026-11-28');
    expect(addInterval('2026-11-26', 2, 'week')).toBe('2026-12-10');
    expect(addInterval('2026-11-30', 3, 'month')).toBe('2027-02-28');
  });

  it('routines get their own copies of the defaults', () => {
    const a = routineOf({ goal: { per: 'day', count: 1 } });
    a.amount.target = 20;
    expect(routineOf({ goal: { per: 'day', count: 1 } }).amount).toEqual(ONCE);
  });
});

describe('amounts', () => {
  const pages: HabitAmount = { target: 20, unit: 'pages', step: 5 };

  it('a day fills by its amount: "12 / 20 pages"', () => {
    const t = track({ often: daily(), amount: pages }, { '2026-10-02': 12, '2026-10-03': 25 });
    expect(dayProgress(t, '2026-10-02')).toEqual({ amount: 12, need: 20, fraction: 0.6 });
    expect(dayProgress(t, '2026-10-03').fraction).toBe(1);
    expect(routineDayState(t, '2026-10-02', '2026-10-04')).toBe('partial');
    expect(routineDayState(t, '2026-10-03', '2026-10-04')).toBe('done');
  });

  it('times a day is the amount in "times": twice a day needs 2', () => {
    const t = track({ often: daily(2) }, { '2026-10-02': 1 });
    expect(dayProgress(t, '2026-10-02')).toEqual({ amount: 1, need: 2, fraction: 0.5 });
  });

  it('a week counts days that reached the target, a big day as more', () => {
    const t = track(
      { often: { type: 'times', per: 'week', count: 3 }, amount: pages },
      // Mon 20 (1), Tue 10 (none), Wed 40 (2): met.
      { '2026-10-12': 20, '2026-10-13': 10, '2026-10-14': 40 },
    );
    expect(periodProgress(t, '2026-10-15')).toMatchObject({
      times: 3,
      amount: 70,
      need: 3,
      met: true,
    });
    expect(routineDayState(t, '2026-10-13', '2026-10-18')).toBe('partial');
    expect(dayProgress(t, '2026-10-13')).toMatchObject({ need: 20 });
  });
});

describe('Avoid', () => {
  const never: HabitOften = { type: 'times', per: 'day', count: 0 };

  it('a day without a tap is kept by itself; "9 days without"', () => {
    const t = track({ kind: 'avoid', often: never }, { '2026-10-17': 1 }, '2026-10-01');
    expect(routineDayState(t, '2026-10-16', '2026-10-26')).toBe('kept');
    expect(routineDayState(t, '2026-10-17', '2026-10-26')).toBe('over');
    expect(routineStats(t, '2026-10-26')).toMatchObject({
      streak: 9,
      best: 16,
      unit: 'day',
      total: 1,
    });
    // Not a to-do, and nothing open on a day without a tap.
    expect(isDueOn(t, '2026-10-26')).toBe(false);
    expect(routineDayState(t, '2026-10-26', '2026-10-26')).toBe('kept');
    // Never slipped since the start: every day counts, today too.
    expect(
      routineStats(track({ kind: 'avoid', often: never }, {}, '2026-10-20'), '2026-10-26').streak,
    ).toBe(7);
  });

  it('at most N a week: slips within the limit keep the run', () => {
    const t = track(
      { kind: 'avoid', often: { type: 'times', per: 'week', count: 3 } },
      { '2026-10-12': 1, '2026-10-13': 2, '2026-10-15': 1, '2026-10-16': 1 },
      '2026-10-12',
    );
    expect(routineDayState(t, '2026-10-12', '2026-10-18')).toBe('slip');
    expect(routineDayState(t, '2026-10-13', '2026-10-18')).toBe('slip');
    expect(routineDayState(t, '2026-10-14', '2026-10-18')).toBe('kept');
    // The 4th and 5th of the week are over.
    expect(routineDayState(t, '2026-10-15', '2026-10-18')).toBe('over');
    expect(routineDayState(t, '2026-10-16', '2026-10-18')).toBe('over');
    expect(routineStats(t, '2026-10-18')).toMatchObject({ streak: 2, best: 3 });
    expect(periodProgress(t, '2026-10-14')).toMatchObject({ amount: 5, need: 3, met: false });
  });

  it('at most an amount a day: "at most 30 min"', () => {
    const t = track(
      {
        kind: 'avoid',
        often: { type: 'times', per: 'day', count: 1 },
        amount: { target: 30, unit: 'min', step: 5 },
      },
      { '2026-10-02': 20, '2026-10-03': 45 },
    );
    expect(routineDayState(t, '2026-10-02', '2026-10-04')).toBe('slip');
    expect(routineDayState(t, '2026-10-03', '2026-10-04')).toBe('over');
    expect(dayProgress(t, '2026-10-02')).toEqual({ amount: 20, need: 30, fraction: 20 / 30 });
    // Never with any amount: any slip is over.
    const nv = track({ kind: 'avoid', often: never }, { '2026-10-02': 1 });
    expect(dayProgress(nv, '2026-10-02')).toEqual({ amount: 1, need: 0, fraction: 1 });
  });
});

describe('chores', () => {
  const weekly: HabitOften = { type: 'every', n: 1, unit: 'week', from: 'done' };

  it('due N after it was last done; never done: from its start', () => {
    const fresh = track({ kind: 'chore', often: weekly }, {}, '2026-10-20');
    expect(nextDueDate(fresh)).toBe('2026-10-20');
    expect(dueIn(fresh, '2026-10-22')).toBe(-2);
    const t = track({ kind: 'chore', often: weekly }, { '2026-10-20': 1 }, '2026-10-01');
    expect(nextDueDate(t)).toBe('2026-10-27');
    // "Due in 3 days", "2 days overdue"
    expect(dueIn(t, '2026-10-24')).toBe(3);
    expect(dueIn(t, '2026-10-29')).toBe(-2);
    expect(isDueOn(t, '2026-10-26')).toBe(false);
    expect(isDueOn(t, '2026-10-27')).toBe(true);
    // In Today until done, and on the day it's done (ticked off).
    expect(isDueOn(t, '2026-10-20')).toBe(true);
  });

  it('monthly chores step to the month’s last day', () => {
    const t = track(
      { kind: 'chore', often: { type: 'every', n: 1, unit: 'month', from: 'done' } },
      {
        '2026-01-31': 1,
      },
      '2026-01-01',
    );
    expect(nextDueDate(t)).toBe('2026-02-28');
  });

  it('days: done, overdue, due today; no streak, times on time', () => {
    const t = track(
      { kind: 'chore', often: { type: 'every', n: 2, unit: 'week', from: 'done' } },
      { '2026-10-01': 1, '2026-10-10': 1, '2026-10-30': 1 },
      '2026-10-01',
    );
    const today = '2026-11-20';
    expect(routineDayState(t, '2026-10-10', today)).toBe('done');
    expect(routineDayState(t, '2026-10-20', today)).toBe('off');
    // Due on the 24th, done on the 30th.
    expect(routineDayState(t, '2026-10-24', today)).toBe('overdue');
    expect(routineDayState(t, '2026-10-29', today)).toBe('overdue');
    expect(routineDayState(t, '2026-11-13', '2026-11-13')).toBe('open');
    expect(routineStats(t, today)).toEqual({
      streak: null,
      best: null,
      unit: null,
      total: 3,
      onTime: { count: 2, of: 3 },
    });
  });

  it('on weekdays: due on its days, missed if not done; no streak', () => {
    // Tuesdays and Fridays; 2026-10-20 is a Tuesday.
    const t = track(
      { kind: 'chore', often: { type: 'times', per: 'day', count: 1, days: [2, 5] } },
      { '2026-10-20': 1 },
      '2026-10-19',
    );
    const today = '2026-10-27';
    expect(isDueOn(t, '2026-10-20')).toBe(true);
    expect(isDueOn(t, '2026-10-21')).toBe(false);
    expect(isDueOn(t, '2026-10-23')).toBe(true);
    expect(routineDayState(t, '2026-10-20', today)).toBe('done');
    expect(routineDayState(t, '2026-10-21', today)).toBe('off');
    expect(routineDayState(t, '2026-10-23', today)).toBe('missed');
    expect(routineDayState(t, today, today)).toBe('open');
    expect(dueIn(t, today)).toBeNull();
    expect(routineStats(t, today)).toEqual({
      streak: null,
      best: null,
      unit: null,
      total: 1,
      onTime: null,
    });
  });

  it('N times a week: due until the week has them', () => {
    // Twice a week (weeks from Monday 2026-10-19).
    const t = track(
      { kind: 'chore', often: { type: 'times', per: 'week', count: 2 } },
      { '2026-10-19': 1, '2026-10-21': 1 },
      '2026-10-19',
    );
    expect(isDueOn(t, '2026-10-21')).toBe(true);
    expect(isDueOn(t, '2026-10-22')).toBe(false);
    expect(isDueOn(t, '2026-10-26')).toBe(true);
    expect(periodProgress(t, '2026-10-22')).toMatchObject({ times: 2, need: 2, met: true });
  });
});

describe('Who: turns and credits', () => {
  const me = 'me';
  const sam = 'sam';
  const tom = 'tom';
  const chore = (who: Routine['who'], byPerson: Record<string, HabitDays>) => ({
    byPerson,
    routine: {
      kind: 'chore',
      often: { type: 'every', n: 1, unit: 'week', from: 'done' },
      amount: ONCE,
      who,
    } as Routine,
  });

  it('the turn goes to whoever of those in did it longest ago; never is longest ago', () => {
    const turns = { mode: 'turns' as const, members: [me, sam, tom] };
    expect(turnOf(chore(turns, {}))).toBe(me); // nobody yet: the first shown
    const h = chore(turns, {
      [me]: days({ '2026-10-10': 1 }),
      [sam]: days({ '2026-10-05': 1 }),
    });
    // Tom never did it.
    expect(turnOf(h)).toBe(tom);
    h.byPerson[tom] = days({ '2026-10-12': 1 });
    expect(turnOf(h)).toBe(sam);
    // Tom isn't in any more: only those in count.
    expect(turnOf(chore({ mode: 'turns', members: [me, tom] }, h.byPerson))).toBe(me);
    // Sam left the list: no turn for her.
    expect(turnOf(h, [me, tom])).toBe(me);
  });

  it('ties go to the first in the order shown', () => {
    const byPerson = { [me]: days({ '2026-10-10': 1 }), [sam]: days({ '2026-10-10': 1 }) };
    expect(turnOf(chore({ mode: 'turns', members: [sam, me] }, byPerson))).toBe(sam);
    expect(turnOf(chore({ mode: 'turns', members: [me, sam] }, byPerson))).toBe(me);
  });

  it('done for someone credits them; doing it yourself on their turn keeps it theirs', () => {
    const turns = { mode: 'turns' as const, members: [me, sam] };
    const base = { [me]: days({ '2026-10-10': 1 }), [sam]: days({ '2026-10-03': 1 }) };
    expect(turnOf(chore(turns, base))).toBe(sam);
    // I do it on Sam's turn, for me ("You did it for her. It stays her turn.").
    const mine = { ...base, [me]: days({ '2026-10-10': 1, '2026-10-17': 1 }) };
    expect(turnOf(chore(turns, mine))).toBe(sam);
    // I tick it off for her ("Ticked off for her. The next turn is yours."): in my log, for her.
    const forHer = {
      ...base,
      [me]: {
        ...days({ '2026-10-10': 1 }),
        '2026-10-17': { count: 1, skipped: false, for: sam },
      },
    };
    expect(turnOf(chore(turns, forHer))).toBe(me);
    expect(credits(forHer).at(-1)).toEqual({ date: '2026-10-17', member: sam, by: me });
    expect(lastBy(chore(turns, forHer))).toEqual({ date: '2026-10-17', member: sam, by: me });
    // Undone (count back to 0): no credit.
    const undone = {
      ...forHer,
      [me]: { ...forHer[me], '2026-10-17': { count: 0, skipped: false, for: sam } },
    };
    expect(turnOf(chore(turns, undone))).toBe(sam);
  });

  it('always one person, anyone, nobody in', () => {
    const byPerson = { [me]: days({ '2026-10-10': 1 }) };
    expect(turnOf(chore({ mode: 'one', person: sam }, byPerson))).toBe(sam);
    expect(turnOf(chore({ mode: 'anyone' }, byPerson))).toBeNull();
    expect(turnOf(chore(null, byPerson))).toBeNull();
    expect(turnOf(chore({ mode: 'turns', members: [] }, byPerson))).toBeNull();
    expect(lastBy(chore({ mode: 'anyone' }, byPerson))).toEqual({
      date: '2026-10-10',
      member: me,
      by: me,
    });
    expect(lastBy(chore({ mode: 'anyone' }, {}))).toBeNull();
  });

  it('a day’s `for` merges like its count, and null takes it back', () => {
    const merged = mergeDays([
      { '2026-10-17': { t: '1', fields: { count: 1, for: sam } } },
      { '2026-10-17': { t: '1', ts: { for: '2' }, fields: { count: 1, for: null } } },
    ]);
    expect(merged).toEqual({ '2026-10-17': { count: 1, skipped: false } });
    expect(mergeDays([{ '2026-10-17': { t: '1', fields: { count: 1, for: sam } } }])).toEqual({
      '2026-10-17': { count: 1, skipped: false, for: sam },
    });
  });
});

// @feature:tasks.add-drag-plus
describe('placeAt: where + was let go for a new routine', () => {
  // (Its rules: ensydo-kernel's routine_place.rs. Here that it crosses as the web sends it.)
  const habits = [
    { id: 'a', listId: null, category: 'fit', order: 'a0' },
    { id: 's', listId: 'home', category: null, order: 'a1' },
    { id: 'b', category: 'fit', order: 'a2' },
  ];
  it('in a list its, among a category’s or on Today the user’s own, in a category its last', () => {
    expect(placeAt(habits, ['home'], { routine: 's', before: false })).toEqual({
      listId: 'home',
      category: null,
      order: 'a1V',
    });
    expect(placeAt(habits, [], { routine: 's', before: false })?.listId).toBeNull();
    const own = { listId: null, category: null, order: 'a0V' };
    const above = { routine: 's', before: true };
    expect(placeAt(habits, ['home'], { ...above, category: '' })).toEqual(own);
    expect(placeAt(habits, ['home'], { ...above, category: 'fit' })).toEqual({
      ...own,
      category: 'fit',
    });
    expect(placeAt(habits, ['home'], { category: 'fit' })?.order).toBe('a3');
  });
  it('null once its routine is gone', () => {
    expect(placeAt(habits, [], { routine: 'gone', before: true })).toBeNull();
  });
});
