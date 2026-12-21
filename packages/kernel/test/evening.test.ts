import { describe, expect, it } from 'vitest';
import { eveningCleared, isEvening, splitEvening } from '@ensydo/kernel';

const TODAY = '2026-10-29';
const task = (id: string, evening: boolean, date: string | null) => ({
  id,
  evening,
  start: date ? { date, time: null } : null,
});

describe('This Evening', () => {
  it('holds tasks flagged for the evening that start today', () => {
    expect(isEvening(task('a', true, TODAY), TODAY)).toBe(true);
    expect(isEvening(task('a', true, '2026-10-28'), TODAY)).toBe(false);
    expect(isEvening(task('a', true, null), TODAY)).toBe(false);
    expect(isEvening(task('a', false, TODAY), TODAY)).toBe(false);
  });

  it('splits Today into the day and the evening, each in its order', () => {
    const tasks = [
      task('a', true, TODAY),
      task('b', false, TODAY),
      task('c', true, '2026-10-20'),
      task('d', true, TODAY),
    ];
    const { day, evening } = splitEvening(tasks, TODAY);
    expect(day.map((t) => t.id)).toEqual(['b', 'c']);
    expect(evening.map((t) => t.id)).toEqual(['a', 'd']);
  });

  it('ends when the task moves to another day or loses its date', () => {
    const t = task('a', true, TODAY);
    expect(eveningCleared(t, { start: { date: '2026-10-30' } })).toEqual({ evening: false });
    expect(eveningCleared(t, { start: null })).toEqual({ evening: false });
    // The same day, no date change, or changes that set it themselves: left alone.
    expect(eveningCleared(t, { start: { date: TODAY } })).toEqual({});
    expect(eveningCleared(t, {})).toEqual({});
    expect(eveningCleared(t, { start: null, evening: true })).toEqual({});
    expect(eveningCleared(task('a', false, TODAY), { start: null })).toEqual({});
  });
});
