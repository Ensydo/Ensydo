import type { ItemFields } from '@ensydo/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formats } from './format.svelte';
import {
  atOccurrence,
  countdownTo,
  fireSource,
  forOccurrence,
  isStreakTime,
  laterReminder,
  routineLine,
  routineLineAlone,
  routineRowLine,
  taskLine,
  withList,
} from './reminder-text';

beforeAll(() => void (formats.time = '24'));
afterAll(() => void (formats.time = 'auto'));

const at = (d: string, hm: string) => new Date(`${d}T${hm}`);
const day = '2030-01-10';

describe('taskLine: why a task reminds, in clock times', () => {
  it('says its time on its day, the day too before it, "Due" without a time', () => {
    const start = { date: day, time: '19:30' };
    expect(taskLine({ start }, 'start', at(day, '19:00'))).toBe('At 19:30');
    expect(taskLine({ start }, 'start', at(day, '19:30'))).toBe('At 19:30');
    expect(taskLine({ start }, 'start', at('2030-01-09', '19:30'))).toBe('Tomorrow at 19:30');
    expect(taskLine({ start: { date: day, time: null } }, 'start', at(day, '09:00'))).toBe(
      'Due today',
    );
  });

  it('says a deadline with its day, and that it has passed', () => {
    const deadline = { date: day, time: '19:30' };
    expect(taskLine({ deadline }, 'deadline', at(day, '18:30'))).toBe('Deadline today 19:30');
    // At the deadline itself it hasn't passed yet.
    expect(taskLine({ deadline }, 'deadline', at(day, '19:30'))).toBe('Deadline today 19:30');
    expect(taskLine({ deadline }, 'deadline', at('2030-01-09', '19:30'))).toBe(
      'Deadline tomorrow 19:30',
    );
    expect(taskLine({ deadline: { date: day, time: null } }, 'deadline', at(day, '09:00'))).toBe(
      'Deadline today',
    );
    // Any reminder after it (a start's, a snooze) says it's overdue.
    const start = { date: day, time: '20:00' };
    expect(taskLine({ start, deadline }, 'start', at(day, '20:00'))).toBe('Overdue since 19:30');
    expect(taskLine({ deadline }, 'snooze', at('2030-01-11', '09:00'))).toBe(
      'Overdue since yesterday 19:30',
    );
  });

  it('says a snooze and what it was for', () => {
    const start = { date: day, time: '19:30' };
    expect(taskLine({ start }, 'snooze', at(day, '19:45'))).toBe('Snoozed, was at 19:30');
    expect(taskLine({ start }, 'snooze', at('2030-01-11', '09:00'))).toBe(
      'Snoozed, was yesterday 19:30',
    );
    expect(taskLine({}, 'snooze', at(day, '09:00'))).toBe('Snoozed');
  });

  it('says nothing for a task without a date', () => {
    expect(taskLine({}, 'start', at(day, '09:00'))).toBe('');
  });
});

describe('which reminder it is and what it counts down to', () => {
  const fields = {
    start: { date: day, time: '19:30' },
    reminders: [-30],
    deadline: { date: '2030-01-11', time: '12:00' },
    deadlineReminders: [-60],
    snoozedUntil: at(day, '20:15').toISOString(),
  };

  it('tells a start, deadline and snooze reminder apart by their time', () => {
    expect(fireSource(fields, at(day, '19:00'))).toBe('start');
    expect(fireSource(fields, at('2030-01-11', '11:00'))).toBe('deadline');
    expect(fireSource(fields, at(day, '20:15'))).toBe('snooze');
  });

  it('counts down to the time a reminder before it is for, not at or after it', () => {
    expect(countdownTo(fields, 'start', at(day, '19:00'))).toEqual(at(day, '19:30'));
    expect(countdownTo(fields, 'deadline', at('2030-01-11', '11:00'))).toEqual(
      at('2030-01-11', '12:00'),
    );
    expect(countdownTo(fields, 'start', at(day, '19:30'))).toBeNull();
    expect(countdownTo(fields, 'snooze', at(day, '19:00'))).toBeNull();
    expect(countdownTo({ start: { date: day, time: null } }, 'start', at(day, '09:00'))).toBeNull();
  });

  it("moves a repeat's start and deadline to the occurrence", () => {
    const of = forOccurrence(fields, '2030-01-12');
    expect(of.start).toEqual({ date: '2030-01-12', time: '19:30' });
    expect(of.deadline).toEqual({ date: '2030-01-13', time: '12:00' });
    expect(of.snoozedUntil).toBeNull();
    expect(forOccurrence(fields, day)).toBe(fields);
  });
});

describe('a routine’s line', () => {
  it('says it’s time, its goal for the day, or that it’s still open', () => {
    const first = { count: 0, target: 1, later: false };
    const later = { count: 0, target: 1, later: true };
    const goal = { count: 1, target: 3, later: true };
    expect([first, goal, later].map(routineLine)).toEqual([
      'Time for your routine',
      '1 of 3 today',
      'Still open today',
    ]);
    // Without a header saying "Routine" (a browser's notification), the line does.
    expect([first, goal, later].map(routineLineAlone)).toEqual([
      'Time for your routine',
      'Routine · 1 of 3 today',
      'Routine · still open today',
    ]);
    expect([first, goal, later].map(routineRowLine)).toEqual([
      'Routine',
      'Routine · 1 of 3 today',
      'Routine · still open',
    ]);
  });

  it('says it’s the last day of the streak for the streak reminder (wfDP03qW)', () => {
    const streak = { count: 1, target: 3, later: true, streak: true };
    expect(routineLine(streak)).toBe('Last day to keep your streak');
    expect(routineLineAlone(streak)).toBe('Last day to keep your streak');
    expect(routineRowLine(streak)).toBe('Routine · last day of the streak');
    expect(isStreakTime(['08:00', '18:00'], at(day, '18:00'))).toBe(false);
    expect(isStreakTime(['08:00'], at(day, '18:00'))).toBe(true);
  });

  it('says it’s time with a goal while nothing is done yet', () => {
    expect(routineLine({ count: 0, target: 3, later: false })).toBe('Time for your routine');
    expect(routineLine({ count: 0, target: 3, later: true })).toBe('Still open today');
  });

  it('is a later one when it reminds earlier that day too', () => {
    expect(laterReminder(['08:00', '20:00'], at(day, '20:00'))).toBe(true);
    expect(laterReminder(['08:00', '20:00'], at(day, '08:00'))).toBe(false);
  });
});

it("reads a repeat's push for the occurrence it fired for, not an earlier open one", () => {
  // Daily at 19:30, reminding at each occurrence; yesterday's is still open.
  const fields = {
    title: 'Pill',
    start: { date: '2030-01-09', time: '19:30' },
    reminders: [0],
    repeat: { freq: 'daily' as const, interval: 1 },
    repeatMode: 'schedule',
  } as unknown as ItemFields;
  const today = at(day, '19:30');
  const of = atOccurrence(fields, today);
  expect(of.start?.date).toBe(day);
  expect(taskLine(of, fireSource(of, today), today)).toBe('At 19:30');
  // Yesterday's own reminder stays yesterday's.
  expect(atOccurrence(fields, at('2030-01-09', '19:30'))).toBe(fields);
});

it('adds the list at the end of the line', () => {
  expect(withList('At 19:30', 'Work')).toBe('At 19:30 · Work');
  expect(withList('', 'Work')).toBe('Work');
  expect(withList('At 19:30', null)).toBe('At 19:30');
});
