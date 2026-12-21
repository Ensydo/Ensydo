import { describe, expect, it } from 'vitest';
import { dayState, habitStats, isDue, shiftDate, weekOf } from '@ensydo/kernel';
import type { HabitData } from '../src/types/habits';

const habit = (
  goal: HabitData['goal'],
  days: Record<string, number | 'skip'>,
  startDate = '2026-10-01',
): HabitData => ({
  goal,
  startDate,
  checkins: Object.fromEntries(
    Object.entries(days).map(([d, c]) => [
      d,
      c === 'skip' ? { count: 0, skipped: true } : { count: c, skipped: false },
    ]),
  ),
});

describe('dates', () => {
  it('shifts across months and finds Mondays', () => {
    expect(shiftDate('2026-10-31', 1)).toBe('2026-11-01');
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekOf('2026-10-15')).toBe('2026-10-12'); // a Thursday
    expect(weekOf('2026-10-18')).toBe('2026-10-12'); // Sunday ends the week
    expect(weekOf('2026-10-12')).toBe('2026-10-12');
    // Weeks from Sunday (a setting).
    expect(weekOf('2026-10-15', 0)).toBe('2026-10-11');
    expect(weekOf('2026-10-18', 0)).toBe('2026-10-18');
    expect(weekOf('2026-10-17', 0)).toBe('2026-10-11');
  });
});

describe('habits', () => {
  const today = '2026-10-15';

  it('tells done, partial, open, missed and skipped days', () => {
    const h = habit(
      { per: 'day', count: 2 },
      { '2026-10-12': 2, '2026-10-13': 1, '2026-10-14': 'skip' },
    );
    expect(dayState(h, '2026-10-12', today)).toBe('done');
    expect(dayState(h, '2026-10-13', today)).toBe('partial');
    expect(dayState(h, '2026-10-14', today)).toBe('skipped');
    expect(dayState(h, '2026-10-11', today)).toBe('missed');
    expect(dayState(h, today, today)).toBe('open');
    expect(dayState(h, '2026-10-16', today)).toBe('none');
    expect(dayState(h, '2026-09-30', today)).toBe('none'); // before the start
    // A day filled in before the start moves it: the days after it count.
    const earlier = habit(
      { per: 'day', count: 1 },
      { '2026-10-10': 1, '2026-10-14': 1 },
      '2026-10-14',
    );
    expect(dayState(earlier, '2026-10-11', today)).toBe('missed');
    expect(habitStats(earlier, today)).toMatchObject({ streak: 1, best: 1 });
  });

  it('counts a daily streak up to today, skipped and off days keep it going', () => {
    // Mon, Wed, Fri only.
    const goal = { per: 'day' as const, count: 1, days: [1, 3, 5] };
    expect(isDue(goal, '2026-10-13')).toBe(false);
    const h = habit(goal, {
      '2026-10-05': 1,
      '2026-10-07': 1,
      '2026-10-09': 'skip',
      '2026-10-12': 1,
      '2026-10-14': 1,
    });
    expect(dayState(h, '2026-10-13', today)).toBe('off');
    // 2026-10-02 (Fri) was missed; 5, 7, (9 skipped), 12, 14 make 4.
    expect(habitStats(h, today)).toMatchObject({ streak: 4, best: 4, unit: 'day', total: 4 });
  });

  it('keeps the streak while today is still open, and breaks it on a missed day', () => {
    const h = habit(
      { per: 'day', count: 1 },
      { '2026-10-10': 1, '2026-10-11': 1, '2026-10-13': 1, '2026-10-14': 1 },
      '2026-10-10',
    );
    const s = habitStats(h, today);
    expect(s.streak).toBe(2);
    expect(s.best).toBe(2);
    // 4 of the 5 days before today (today is open, not counted).
    expect(s.rate).toBeCloseTo(4 / 5);
  });

  it('counts weekly goals in weeks; skipped days lower the goal', () => {
    const goal = { per: 'week' as const, count: 3 };
    const h = habit(
      goal,
      {
        // Week of 5 Oct: 3 check-ins, met.
        '2026-10-05': 1,
        '2026-10-06': 1,
        '2026-10-08': 1,
        // Week of 12 Oct (this week): 1 check-in and a skipped day: 1 of 2 so far, still going.
        '2026-10-12': 1,
        '2026-10-13': 'skip',
      },
      '2026-10-05',
    );
    expect(habitStats(h, today)).toMatchObject({ streak: 1, best: 1, unit: 'week' });
    expect(habitStats(h, '2026-10-21')).toMatchObject({ streak: 0, best: 1 });
    h.checkins['2026-10-14'] = { count: 1, skipped: false };
    expect(habitStats(h, today).streak).toBe(2);
    expect(dayState(h, '2026-10-07', today)).toBe('none');
    expect(dayState(h, '2026-10-06', today)).toBe('done');
  });

  it('counts weekly goals from Sunday when weeks start then', () => {
    // Sat 10 Oct and Sun 11 Oct: one week from Monday, two from Sunday.
    const h = habit({ per: 'week', count: 2 }, { '2026-10-10': 1, '2026-10-11': 1 }, '2026-10-05');
    const today = '2026-10-21';
    expect(habitStats(h, today, 1).best).toBe(1);
    expect(habitStats(h, today, 0).best).toBe(0);
  });
});
