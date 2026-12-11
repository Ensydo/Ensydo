import { describe, expect, it } from 'vitest';
import {
  amountLabel,
  fitAmount,
  maxDayCount,
  maxTarget,
  oftenLabel,
  presetOf,
  sameOften,
  switchedOften,
} from './routine-editor';

describe('routine editor', () => {
  it('finds presets, weekdays in any order', () => {
    expect(
      presetOf('build', { type: 'times', per: 'day', count: 1, days: [5, 4, 3, 2, 1] })?.id,
    ).toBe('weekdays');
    expect(presetOf('avoid', { type: 'times', per: 'day', count: 0 })?.id).toBe('never');
    expect(presetOf('chore', { type: 'every', n: 2, unit: 'week', from: 'done' })?.id).toBe(
      'weeks-2',
    );
    expect(presetOf('build', { type: 'times', per: 'week', count: 4 })).toBeUndefined();
    // All seven days are every day
    expect(
      sameOften(
        { type: 'times', per: 'day', count: 1, days: [0, 1, 2, 3, 4, 5, 6] },
        { type: 'times', per: 'day', count: 1 },
      ),
    ).toBe(true);
  });

  it('words how often for each kind', () => {
    expect(oftenLabel('build', { type: 'times', per: 'day', count: 1 })).toBe('Every day');
    expect(oftenLabel('build', { type: 'times', per: 'day', count: 2 })).toBe('Twice a day');
    expect(oftenLabel('build', { type: 'times', per: 'day', count: 4 })).toBe('4 times a day');
    expect(oftenLabel('build', { type: 'times', per: 'month', count: 2 })).toBe('2 times a month');
    expect(oftenLabel('build', { type: 'every', n: 3, unit: 'day', from: 'done' })).toBe(
      'Every few days',
    );
    expect(oftenLabel('build', { type: 'every', n: 10, unit: 'day', from: 'done' })).toBe(
      "Every 10 days, after it's done",
    );
    expect(oftenLabel('build', { type: 'every', n: 2, unit: 'week', from: 'schedule' })).toBe(
      'Every 2 weeks',
    );
    expect(oftenLabel('avoid', { type: 'times', per: 'week', count: 2 })).toBe('At most 2 a week');
    expect(oftenLabel('avoid', { type: 'times', per: 'day', count: 0 })).toBe('Never');
    expect(oftenLabel('avoid', { type: 'times', per: 'week', count: 0 })).toBe('Never');
    expect(oftenLabel('build', { type: 'times', per: 'day', count: 1, days: [1, 3] })).toBe(
      'Mon, Wed',
    );
    expect(oftenLabel('build', { type: 'times', per: 'day', count: 2, days: [1, 3] })).toBe(
      '2 times a day · Mon, Wed',
    );
    // Chores always count from when they're done: not said again
    expect(oftenLabel('chore', { type: 'every', n: 10, unit: 'day', from: 'done' })).toBe(
      'Every 10 days',
    );
    // …so a chore on schedule says so; on weekdays, as Do
    expect(oftenLabel('chore', { type: 'every', n: 2, unit: 'week', from: 'schedule' })).toBe(
      'Every 2 weeks · On schedule',
    );
    expect(oftenLabel('chore', { type: 'times', per: 'day', count: 1, days: [2, 5] })).toBe(
      'Tue, Fri',
    );
  });

  it('switching kind keeps what the new kind can have, else its first preset', () => {
    const daily = { type: 'times', per: 'day', count: 1 } as const;
    // A new routine's untouched Every day: Avoid starts at Never, a chore at Every week
    expect(switchedOften('build', 'avoid', daily)).toEqual({ type: 'times', per: 'day', count: 0 });
    expect(switchedOften('build', 'chore', daily)).toEqual({
      type: 'every',
      n: 1,
      unit: 'week',
      from: 'done',
    });
    const week3 = { type: 'times', per: 'week', count: 3 } as const;
    expect(switchedOften('build', 'avoid', week3)).toEqual(week3);
    // Weekdays aren't a limit
    expect(
      switchedOften('build', 'avoid', { type: 'times', per: 'day', count: 1, days: [1, 3] }),
    ).toEqual({ type: 'times', per: 'day', count: 0 });
    const every10 = { type: 'every', n: 10, unit: 'day', from: 'done' } as const;
    expect(switchedOften('build', 'chore', every10)).toEqual(every10);
    // A chore can be N times a week too
    expect(switchedOften('build', 'chore', week3)).toEqual(week3);
    // A monthly chore stays monthly as Do
    const monthly = { type: 'every', n: 1, unit: 'month', from: 'done' } as const;
    expect(switchedOften('chore', 'build', monthly)).toEqual(monthly);
    // Never isn't a Do goal
    expect(switchedOften('avoid', 'build', { type: 'times', per: 'day', count: 0 })).toEqual(daily);
  });

  it("keeps a day's amount within what a check-in holds", () => {
    const twice = { type: 'times', per: 'day', count: 2 } as const;
    expect(maxTarget(twice)).toBe(49999);
    expect(maxTarget({ type: 'times', per: 'week', count: 5 })).toBe(99999);
    // 2000 ml a day (gqPyh2rP: 999 was the most until 2026-11-30)
    const water = { target: 2000, unit: 'ml', step: 250 };
    expect(fitAmount(water, { type: 'times', per: 'day', count: 1 })).toEqual(water);
    expect(fitAmount({ target: 80000, unit: 'ml', step: 250 }, twice)).toEqual({
      target: 49999,
      unit: 'ml',
      step: 250,
    });
    expect(fitAmount({ target: 0, unit: '  ', step: 500000 }, twice)).toEqual({
      target: 1,
      unit: 'times',
      step: 99999,
    });
    expect(maxDayCount({ target: 250, unit: 'ml', step: 250 })).toBe(399);
  });

  it('words how much', () => {
    expect(amountLabel({ target: 1, unit: 'times', step: 1 })).toBe('Once');
    expect(amountLabel({ target: 20, unit: 'pages', step: 5 })).toBe('20 pages');
    expect(amountLabel({ target: 90, unit: 'min', step: 5 })).toBe('1 h 30');
    expect(amountLabel({ target: 120, unit: 'min', step: 5 })).toBe('2 h');
    expect(amountLabel({ target: 45, unit: 'min', step: 5 })).toBe('45 min');
    expect(amountLabel({ target: 3, unit: 'laps', step: 1 })).toBe('3 laps');
    expect(amountLabel({ target: 1, unit: 'pages', step: 5 })).toBe('1 page');
    expect(amountLabel({ target: 2, unit: 'times', step: 1 })).toBe('2 times');
    expect(
      fitAmount({ target: 2, unit: ' laps ', step: 1 }, { type: 'times', per: 'week', count: 1 })
        .unit,
    ).toBe('laps');
  });
});
