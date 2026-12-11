import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formats } from './format.svelte';
import { goalLabel, habitIcon, weekdayName } from './habits';

beforeEach(() => {
  formats.week = 'mon';
});
afterEach(() => {
  formats.week = 'auto';
});

describe('weekdayName', () => {
  it('names the weekday, 0 being Sunday', () => {
    expect(weekdayName(0)).toBe('Sun');
    expect(weekdayName(3)).toBe('Wed');
    expect(weekdayName(6, 'narrow')).toBe('S');
  });
});

describe('goalLabel', () => {
  it('says how often', () => {
    expect(goalLabel({ per: 'day', count: 1 })).toBe('Every day');
    expect(goalLabel({ per: 'day', count: 8 })).toBe('8 times a day');
    expect(goalLabel({ per: 'week', count: 3, days: [1] })).toBe('3 times a week');
  });

  it('names the days in the order the week runs, all seven being every day', () => {
    expect(goalLabel({ per: 'day', count: 1, days: [5, 1, 3] })).toBe('Mon, Wed, Fri');
    expect(goalLabel({ per: 'day', count: 2, days: [0, 6] })).toBe('2 times a day · Sat, Sun');
    expect(goalLabel({ per: 'day', count: 1, days: [0, 1, 2, 3, 4, 5, 6] })).toBe('Every day');
    formats.week = 'sun';
    expect(goalLabel({ per: 'day', count: 1, days: [6, 0] })).toBe('Sun, Sat');
  });
});

describe('habitIcon', () => {
  it('takes the habit’s own icon or a target', () => {
    expect(habitIcon({ icon: null, color: 'red' })).toEqual({
      icon: 'lucide:target',
      color: 'red',
      inbox: false,
    });
    expect(habitIcon({ icon: 'emoji:🏃', color: null }).icon).toBe('emoji:🏃');
  });
});
