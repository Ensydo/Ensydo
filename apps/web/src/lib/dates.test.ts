import { describe, expect, it } from 'vitest';
import {
  parseDuration,
  addDays,
  compareDue,
  dayHint,
  dayLabel,
  deadlineLabel,
  dueLabel,
  durationLabel,
  eveningReminders,
  isOverdue,
  localDate,
  nextMonday,
  reminderChipLabel,
  nextWeekday,
  parseTime,
  reminderLabel,
  reminderWhen,
  repeatLabel,
} from './dates';

describe('dates', () => {
  it('works with local calendar dates', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('labels days relative to today', () => {
    const today = '2026-10-12';
    expect(dayLabel('2026-10-12', today)).toBe('Today');
    expect(dayLabel('2026-10-13', today)).toBe('Tomorrow');
    expect(dayLabel('2026-10-11', today)).toBe('Yesterday');
    expect(dayLabel('2027-01-02', today)).toMatch(/2027/);
  });

  it("says a day group's date and how far off it is, not for today", () => {
    const today = '2026-10-12';
    expect(dayHint('2026-10-12', today)).not.toMatch(/ in /);
    expect(dayHint('2026-10-12', today)).toMatch(/12/);
    expect(dayHint('2026-10-13', today)).toMatch(/13/);
    expect(dayHint('2026-10-13', today)).not.toMatch(/ in /);
    expect(dayHint('2026-10-15', today)).toMatch(/^\D*15\D* · in 3 days$/);
    // Across the switch to winter time (25 Oct in Europe) still whole days
    expect(dayHint('2026-10-27', '2026-10-24')).toMatch(/in 3 days$/);
  });

  it('counts down deadlines in their last week', () => {
    const today = '2026-10-12';
    expect(deadlineLabel({ date: '2026-10-12', time: null }, today)).toBe('Today');
    expect(deadlineLabel({ date: '2026-10-11', time: null }, today)).toBe('Yesterday');
    expect(deadlineLabel({ date: '2026-10-13', time: null }, today)).toBe('1 day left');
    expect(deadlineLabel({ date: '2026-10-15', time: '14:00' }, today)).toMatch(/^3 days left, /);
    expect(deadlineLabel({ date: '2026-10-19', time: null }, today)).toBe('7 days left');
    expect(deadlineLabel({ date: '2026-10-20', time: null }, today)).toBe(
      dayLabel('2026-10-20', today),
    );
  });

  it('knows what is overdue', () => {
    const now = new Date(2026, 9, 12, 14, 0);
    expect(isOverdue({ date: '2026-10-11', time: null }, now)).toBe(true);
    expect(isOverdue({ date: '2026-10-12', time: null }, now)).toBe(false);
    expect(isOverdue({ date: '2026-10-12', time: '13:59' }, now)).toBe(true);
    expect(isOverdue({ date: '2026-10-12', time: '14:00' }, now)).toBe(false);
  });

  it('sorts by date, all-day first, no date last', () => {
    const a = { date: '2026-10-12', time: null };
    const b = { date: '2026-10-12', time: '09:00' };
    const c = { date: '2026-10-13', time: null };
    expect([c, null, b, a].sort(compareDue)).toEqual([a, b, c, null]);
  });

  it('labels reminders', () => {
    expect(reminderLabel(0, true)).toBe("When it's due");
    expect(reminderLabel(-30, true)).toBe('30 minutes before');
    expect(reminderLabel(-1440, true)).toBe('1 day before');
    expect(reminderLabel(540, false)).toMatch(/^On the day, 9:00/);
    expect(reminderLabel(-900, false)).toMatch(/^1 day before, 9:00/);
    expect(reminderLabel(-10080 + 540, false)).toMatch(/^1 week before, 9:00/);
  });

  it('says when a reminder fires, its day in full', () => {
    const day = { date: '2026-12-03', time: null };
    expect(reminderWhen(day, -1440 + 540, '2026-11-01')).toMatch(/^Wed, (Dec 2|2 Dec), 9:00/);
    expect(reminderWhen({ ...day, time: '00:10' }, -15, '2026-11-01')).toMatch(
      /^Wed, (Dec 2|2 Dec), (23:55|11:55)/,
    );
    // Another year: with it.
    expect(reminderWhen(day, 540, '2027-01-01')).toMatch(/2026, 9:00/);
  });
});

describe('repeatLabel', () => {
  it('names common rules', () => {
    expect(repeatLabel({ freq: 'daily', interval: 1 })).toBe('Daily');
    expect(repeatLabel({ freq: 'monthly', interval: 3 })).toBe('Every 3 months');
    expect(repeatLabel({ freq: 'monthly', interval: 1, day: 31, last: true })).toBe(
      'Monthly on the last day',
    );
    expect(repeatLabel({ freq: 'monthly', interval: 2, day: 31, last: true })).toBe(
      'Every 2 months on the last day',
    );
    expect(repeatLabel({ freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] })).toBe(
      'Every weekday',
    );
    expect(repeatLabel({ freq: 'weekly', interval: 2, days: [1, 5] })).toMatch(
      /^Every 2 weeks on Mon, Fri$/,
    );
    expect(repeatLabel({ freq: 'daily', interval: 3, from: 'done' })).toBe(
      'Every 3 days after completion',
    );
    expect(repeatLabel({ freq: 'daily', interval: 3, from: 'due' })).toBe('Every 3 days');
  });
});

describe('parseTime', () => {
  it('reads common ways to type a time', () => {
    expect(parseTime('9')).toBe('09:00');
    expect(parseTime('9:30')).toBe('09:30');
    expect(parseTime('0930')).toBe('09:30');
    expect(parseTime('21.15')).toBe('21:15');
    expect(parseTime('9pm')).toBe('21:00');
    expect(parseTime('12 am')).toBe('00:00');
    expect(parseTime('12:30p')).toBe('12:30');
    expect(parseTime('25')).toBeNull();
    expect(parseTime('13pm')).toBeNull();
    expect(parseTime('soon')).toBeNull();
  });
});

describe('eveningReminders (pGAmkgPe)', () => {
  const at = (h: number, min = 0) => new Date(2026, 9, 31, h, min);
  it('offers the evening from 17:00, earliest first', () => {
    expect(eveningReminders(at(10))).toEqual([17 * 60, 18 * 60, 19 * 60, 20 * 60]);
    expect(eveningReminders(at(16, 59))).toEqual([17 * 60, 18 * 60, 19 * 60, 20 * 60]);
  });
  it('only the hours still ahead', () => {
    expect(eveningReminders(at(17, 0))).toEqual([18 * 60, 19 * 60, 20 * 60, 21 * 60]);
    expect(eveningReminders(at(19, 40))).toEqual([20 * 60, 21 * 60, 22 * 60]);
    expect(eveningReminders(at(22, 5))).toEqual([]);
  });
});

describe('durations (vIohy5ee)', () => {
  it('reads a length as typed: minutes, h:mm, units, days', () => {
    expect(parseDuration('75')).toBe(75);
    expect(parseDuration('1:15')).toBe(75);
    expect(parseDuration('1h 15m')).toBe(75);
    expect(parseDuration('1.5h')).toBe(90);
    expect(parseDuration('90 min')).toBe(90);
    expect(parseDuration('3d')).toBe(3 * 24 * 60);
    expect(parseDuration('2 Tage')).toBe(2 * 24 * 60);
  });
  it('reads nothing from what isn’t a length, too short or over a year', () => {
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('soon')).toBeNull();
    expect(parseDuration('2')).toBeNull();
    expect(parseDuration('400d')).toBeNull();
  });
  it('says a timed task from when to when, one over days from its first to its last', () => {
    expect(dueLabel({ date: '2026-11-23', time: '16:30' }, '2026-11-01', 60)).toMatch(
      /4:30\s?PM–5:30\s?PM$/,
    );
    expect(dueLabel({ date: '2026-11-10', time: null }, '2026-11-01', 3 * 24 * 60)).toMatch(
      /Nov 10 – Nov 12|10 Nov – 12 Nov/,
    );
    expect(dueLabel({ date: '2026-11-10', time: null }, '2026-11-01', 24 * 60)).not.toContain('–');
  });
  it('names a length in whole days as days', () => {
    expect(durationLabel(2 * 24 * 60)).toBe('2 days');
    // One day isn't "1 days": a day's hours
    expect(durationLabel(24 * 60)).toBe('24 h');
    expect(durationLabel(75)).toBe('1 h 15 min');
  });
});

describe('nextMonday (2vuEaFFg)', () => {
  it('is the coming Monday, a week on from a Monday', () => {
    // 2026-12-07 is a Monday
    expect(nextMonday('2026-12-02')).toBe('2026-12-07'); // Wednesday
    expect(nextMonday('2026-12-06')).toBe('2026-12-07'); // Sunday
    expect(nextMonday('2026-12-07')).toBe('2026-12-14'); // Monday
    expect(nextMonday('2026-12-29')).toBe('2027-01-04'); // across the year
  });
  it('finds any weekday the same way', () => {
    expect(nextWeekday(5, '2026-12-02')).toBe('2026-12-04'); // Friday from a Wednesday
    expect(nextWeekday(5, '2026-12-04')).toBe('2026-12-11'); // from a Friday: the next one
  });
});

describe('reminderChipLabel (2vuEaFFg)', () => {
  it('says only the amount: the label above says "before"', () => {
    expect(reminderChipLabel(0, true)).toBe('On time');
    expect(reminderChipLabel(-15, true)).toBe('15 min');
    expect(reminderChipLabel(-120, true)).toBe('2 h');
    expect(reminderChipLabel(-24 * 60, true)).toBe('1 day');
    expect(reminderChipLabel(9 * 60, false)).toBe('On the day');
    expect(reminderChipLabel(-2 * 24 * 60 + 9 * 60, false)).toBe('2 days');
    expect(reminderChipLabel(-7 * 24 * 60 + 9 * 60, false)).toBe('1 week');
  });
});
