import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import {
  advance,
  advancePast,
  monthEnd,
  nextDue,
  nextOccurrence,
  splitRepeat,
  withLast,
} from '@ensydo/kernel';
import { RepeatSchema } from '@ensydo/kernel';
import type { Repeat } from '../src/types/schema';

describe('nextOccurrence', () => {
  it('steps days, months and years', () => {
    expect(nextOccurrence('2026-10-11', { freq: 'daily', interval: 1 })).toBe('2026-10-12');
    expect(nextOccurrence('2026-12-30', { freq: 'daily', interval: 3 })).toBe('2027-01-02');
    expect(nextOccurrence('2026-10-11', { freq: 'monthly', interval: 1 })).toBe('2026-11-11');
    expect(nextOccurrence('2027-01-31', { freq: 'monthly', interval: 1 })).toBe('2027-02-28');
    expect(nextOccurrence('2026-11-30', { freq: 'monthly', interval: 3 })).toBe('2027-02-28');
    expect(nextOccurrence('2028-02-29', { freq: 'yearly', interval: 1 })).toBe('2029-02-28');
    expect(nextOccurrence('2026-10-11', { freq: 'yearly', interval: 2 })).toBe('2028-10-11');
  });

  it('steps weeks, on the due weekday or the named ones', () => {
    // 2026-10-11 is a Sunday.
    expect(nextOccurrence('2026-10-11', { freq: 'weekly', interval: 1 })).toBe('2026-10-18');
    expect(nextOccurrence('2026-10-11', { freq: 'weekly', interval: 2 })).toBe('2026-10-25');
    const weekdays: Repeat = { freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] };
    expect(nextOccurrence('2026-10-09', weekdays)).toBe('2026-10-12'); // Fri -> Mon
    expect(nextOccurrence('2026-10-12', weekdays)).toBe('2026-10-13');
    const monFri2: Repeat = { freq: 'weekly', interval: 2, days: [1, 5] };
    expect(nextOccurrence('2026-10-12', monFri2)).toBe('2026-10-16'); // Mon -> Fri, same week
    expect(nextOccurrence('2026-10-16', monFri2)).toBe('2026-10-26'); // Fri -> Mon in 2 weeks
    const monFri3: Repeat = { ...monFri2, interval: 3 };
    expect(nextOccurrence('2026-10-16', monFri3)).toBe('2026-11-02'); // Fri -> Mon in 3 weeks
    // The week ends with Sunday: the Monday after it belongs to the week that's left out.
    const sunMon2: Repeat = { ...monFri2, days: [0, 1] };
    expect(nextOccurrence('2026-10-11', sunMon2)).toBe('2026-10-19');
  });
});

describe('nextDue after completion', () => {
  const done = (r: Repeat): Repeat => ({ ...r, from: 'done' });

  it('counts from the day it was completed, not from the due date', () => {
    expect(nextDue('2026-10-01', done({ freq: 'daily', interval: 3 }), '2026-10-20')).toBe(
      '2026-10-23',
    );
    // Completed early too.
    expect(nextDue('2026-10-30', done({ freq: 'daily', interval: 3 }), '2026-10-20')).toBe(
      '2026-10-23',
    );
    expect(nextDue('2026-10-01', done({ freq: 'weekly', interval: 2 }), '2026-10-20')).toBe(
      '2026-11-03',
    );
    expect(nextDue('2026-08-31', done({ freq: 'monthly', interval: 1 }), '2026-10-31')).toBe(
      '2026-11-30',
    );
    expect(nextDue('2025-01-01', done({ freq: 'yearly', interval: 1 }), '2026-10-20')).toBe(
      '2027-10-20',
    );
  });

  it('picks the next listed weekday after the completion day', () => {
    const monFri = done({ freq: 'weekly', interval: 1, days: [1, 5] });
    expect(nextDue('2026-10-05', monFri, '2026-10-20')).toBe('2026-10-23'); // Tue -> Fri
    expect(nextDue('2026-10-05', monFri, '2026-10-23')).toBe('2026-10-26'); // Fri -> Mon
  });

  it('treats a missing or "due" mode as on schedule', () => {
    const r: Repeat = { freq: 'daily', interval: 3, from: 'due' };
    expect(nextDue('2026-10-21', r, '2026-10-20')).toBe('2026-10-24');
  });
});

describe('nextDue', () => {
  it("doesn't land in the past", () => {
    expect(nextDue('2026-10-01', { freq: 'daily', interval: 1 }, '2026-10-11')).toBe('2026-10-11');
    expect(nextDue('2026-10-01', { freq: 'weekly', interval: 1 }, '2026-10-11')).toBe('2026-10-15');
    // Completed early: the next one after the due date.
    expect(nextDue('2026-10-20', { freq: 'daily', interval: 1 }, '2026-10-11')).toBe('2026-10-21');
  });
});

describe('advance (end, count, pause)', () => {
  const weekly: Repeat = { freq: 'weekly', interval: 1 };
  it('without an end, moves on and keeps the rule as it is', () => {
    expect(advance('2026-10-11', weekly, '2026-10-11')).toEqual({
      date: '2026-10-18',
      repeat: weekly,
    });
  });
  it('counts down and ends on the last occurrence', () => {
    const r = advance('2026-10-11', { ...weekly, left: 3 }, '2026-10-11');
    expect(r).toEqual({ date: '2026-10-18', repeat: { ...weekly, left: 2 } });
    const r2 = advance('2026-10-18', r!.repeat, '2026-10-18');
    expect(r2?.repeat.left).toBe(1);
    expect(advance('2026-10-25', r2!.repeat, '2026-10-25')).toBeNull();
    expect(advance('2026-10-11', { ...weekly, left: 1 }, '2026-10-11')).toBeNull();
  });
  it('ends when the next occurrence is after the until date', () => {
    expect(advance('2026-10-11', { ...weekly, until: '2026-10-18' }, '2026-10-11')?.date).toBe(
      '2026-10-18',
    );
    expect(advance('2026-10-11', { ...weekly, until: '2026-10-17' }, '2026-10-11')).toBeNull();
    // Completed late: the next one not before today may fall past the end.
    expect(advance('2026-10-11', { ...weekly, until: '2026-10-20' }, '2026-10-25')).toBeNull();
  });
  it('does not move on when paused', () => {
    expect(advance('2026-10-11', { ...weekly, paused: true }, '2026-10-11')).toBeNull();
  });
});

describe('splitRepeat', () => {
  it('keeps a paused repeat paused, with its end', () => {
    const rule: Repeat = { freq: 'daily', interval: 1 };
    expect(splitRepeat({ ...rule, paused: true })).toEqual({
      repeat: rule,
      repeatEnd: { paused: true },
    });
    expect(splitRepeat({ ...rule, left: 2, paused: true })).toEqual({
      repeat: rule,
      repeatEnd: { left: 2, paused: true },
    });
  });
});

describe('advancePast: one Done covers everything due so far', () => {
  const daily = { freq: 'daily' as const, interval: 1 };
  it('a daily 9:00 task three days late: done before 9 it is due today, after 9 tomorrow', () => {
    const due = { date: '2026-10-16', time: '09:00' };
    expect(advancePast(due, daily, new Date(2026, 9, 19, 8))?.date).toBe('2026-10-19');
    expect(advancePast(due, daily, new Date(2026, 9, 19, 10))?.date).toBe('2026-10-20');
  });
  it('an all-day one late is next due tomorrow; on time it moves on as before', () => {
    expect(
      advancePast({ date: '2026-10-16', time: null }, daily, new Date(2026, 9, 19, 8))?.date,
    ).toBe('2026-10-20');
    expect(
      advancePast({ date: '2026-10-19', time: '09:00' }, daily, new Date(2026, 9, 19, 8))?.date,
    ).toBe('2026-10-20');
  });
  it('uses up one of its count, also when today’s time has gone by', () => {
    const due = { date: '2026-10-16', time: '09:00' };
    for (const [hour, date] of [
      [8, '2026-10-19'],
      [10, '2026-10-20'],
    ] as const)
      expect(advancePast(due, { ...daily, left: 3 }, new Date(2026, 9, 19, hour))).toEqual({
        date,
        repeat: { ...daily, left: 2 },
      });
  });
  it('after completion and until work as before', () => {
    const due = { date: '2026-10-16', time: '09:00' };
    expect(advancePast(due, { ...daily, from: 'done' }, new Date(2026, 9, 19, 10))?.date).toBe(
      '2026-10-20',
    );
    expect(
      advancePast(due, { ...daily, until: '2026-10-19' }, new Date(2026, 9, 19, 10)),
    ).toBeNull();
  });
});

describe('monthly and yearly keep their day of month', () => {
  const monthly: Repeat = { freq: 'monthly', interval: 1 };
  /** The due dates of `count` completions on the due day, from `date`. */
  const series = (date: string, rule: Repeat, count: number) => {
    const out: string[] = [];
    let step = { date, repeat: rule };
    for (let i = 0; i < count; i++) {
      step = advance(step.date, step.repeat, step.date)!;
      out.push(step.date);
    }
    return out;
  };

  it('the 31st: last day in short months, back on the 31st after them', () => {
    expect(series('2027-01-31', monthly, 6)).toEqual([
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
      '2027-06-30',
      '2027-07-31',
    ]);
  });

  it('the 30th and the 29th come back after February', () => {
    expect(series('2027-01-30', monthly, 3)).toEqual(['2027-02-28', '2027-03-30', '2027-04-30']);
    expect(series('2028-01-29', monthly, 2)).toEqual(['2028-02-29', '2028-03-29']);
    expect(series('2027-01-29', monthly, 2)).toEqual(['2027-02-28', '2027-03-29']);
  });

  it('every 2 months from Dec 31', () => {
    expect(series('2026-12-31', { ...monthly, interval: 2 }, 4)).toEqual([
      '2027-02-28',
      '2027-04-30',
      '2027-06-30',
      '2027-08-31',
    ]);
  });

  it('yearly on Feb 29: Feb 28 in common years, Feb 29 again in leap years', () => {
    expect(series('2028-02-29', { freq: 'yearly', interval: 1 }, 4)).toEqual([
      '2029-02-28',
      '2030-02-28',
      '2031-02-28',
      '2032-02-29',
    ]);
  });

  it('stores the day only while a short month cuts it short', () => {
    const feb = advance('2027-01-31', monthly, '2027-01-31')!;
    expect(feb.repeat).toEqual({ ...monthly, day: 31 });
    expect(advance(feb.date, feb.repeat, feb.date)!.repeat).toEqual(monthly);
    // A plain day never needs it.
    expect(advance('2027-01-15', monthly, '2027-01-15')!.repeat).toEqual(monthly);
  });

  it('keeps the day and the count through a late completion', () => {
    const r = advance('2027-01-31', { ...monthly, left: 5 }, '2027-03-05')!;
    expect(r).toEqual({ date: '2027-03-31', repeat: { ...monthly, left: 4 } });
    const late = advancePast(
      { date: '2027-01-31', time: null },
      { ...monthly, left: 5 },
      new Date(2027, 3, 5),
    )!;
    expect(late).toEqual({ date: '2027-04-30', repeat: { ...monthly, day: 31, left: 4 } });
  });

  it('ignores a stored day once the date was moved off it', () => {
    // Moved to the 15th by hand, or stepped on to Mar 28 by an older client.
    expect(nextOccurrence('2027-02-15', { ...monthly, day: 31 })).toBe('2027-03-15');
    expect(nextOccurrence('2027-03-28', { ...monthly, day: 31 })).toBe('2027-04-28');
    expect(advance('2027-03-28', { ...monthly, day: 31 }, '2027-03-28')!.repeat).toEqual(monthly);
    // Without a stored day (rules from before it), the date's own day.
    expect(nextOccurrence('2027-02-28', monthly)).toBe('2027-03-28');
  });

  it('"from done" counts a month from the completion day, with no day kept', () => {
    const done: Repeat = { ...monthly, from: 'done' };
    const r = advance('2027-01-31', done, '2027-01-31')!;
    expect(r).toEqual({ date: '2027-02-28', repeat: done });
    expect(advance(r.date, { ...done, day: 31 }, '2027-02-28')!).toEqual({
      date: '2027-03-28',
      repeat: done,
    });
  });
});

describe('monthly on the last day', () => {
  const last = withLast({ freq: 'monthly', interval: 1 } as Repeat, true);

  it('is stored with day 31 and passes the schema', () => {
    expect(last).toEqual({ freq: 'monthly', interval: 1, last: true, day: 31 });
    expect(() => v.parse(RepeatSchema, last)).not.toThrow();
    expect(withLast(last, false)).toEqual({ freq: 'monthly', interval: 1 });
    expect(withLast({ freq: 'weekly', interval: 1 } as Repeat, true)).toEqual({
      freq: 'weekly',
      interval: 1,
    });
  });

  it('finds month ends', () => {
    expect(monthEnd('2026-02-10')).toBe('2026-02-28');
    expect(monthEnd('2028-02-01')).toBe('2028-02-29');
    expect(monthEnd('2026-12-31')).toBe('2026-12-31');
  });

  it('steps from one month end to the next, short months and leap years too', () => {
    const dates = ['2027-11-30'];
    for (let i = 0; i < 5; i++) dates.push(advance(dates.at(-1)!, last, '2027-01-01')!.date);
    expect(dates).toEqual([
      '2027-11-30',
      '2027-12-31',
      '2028-01-31',
      '2028-02-29',
      '2028-03-31',
      '2028-04-30',
    ]);
  });

  it('keeps the rule as it is, so it never needs a write', () => {
    const step = advance('2026-04-30', last, '2026-04-01')!;
    expect(step).toEqual({ date: '2026-05-31', repeat: last });
    expect(advance('2026-05-31', last, '2026-04-01')!.repeat).toEqual(last);
  });

  it('goes to the month end of a date moved off it', () => {
    expect(nextOccurrence('2026-10-15', last)).toBe('2026-10-31');
    expect(nextOccurrence('2026-10-31', { ...last, interval: 2 })).toBe('2026-12-31');
  });

  it('from completion: the month end a month after the done day', () => {
    expect(nextDue('2026-10-31', { ...last, from: 'done' }, '2026-10-15')).toBe('2026-11-30');
  });

  it('catches up past missed month ends to the next one ahead', () => {
    expect(nextDue('2026-01-31', last, '2026-05-01')).toBe('2026-05-31');
    const late = advancePast(
      { date: '2026-03-31', time: '09:00' },
      last,
      new Date(2026, 4, 31, 10),
    );
    expect(late).toEqual({ date: '2026-06-30', repeat: last });
  });

  it('older clients, which strip `last`, still step month end to month end from day 31', () => {
    const { last: _, ...old } = last;
    expect(advance('2026-04-30', old, '2026-04-01')!.date).toBe('2026-05-31');
    expect(
      advance('2026-05-31', advance('2026-04-30', old, '2026-04-01')!.repeat, '2026-04-01')!.date,
    ).toBe('2026-06-30');
  });

  it('only monthly rules use it', () => {
    const yearly = { freq: 'yearly', interval: 1, last: true } as Repeat;
    expect(nextOccurrence('2026-03-15', yearly)).toBe('2027-03-15');
  });
});
