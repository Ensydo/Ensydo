import { describe, expect, it } from 'vitest';
import { CalendarRangeChoice } from './calendar-range-choice.svelte.js';

// 3unLT5wV: the range picked is what the calendar opens on; a day gone into shows for the visit
// only. The client project has no DOM: the choice gets a window with a localStorage of its own.

type R = 'day' | 'week' | 'month';
const KEY = 'test:calendar-range';

function fakeWindow() {
  const items = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  return {
    localStorage,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as typeof globalThis & Window;
}
const make = (w: typeof globalThis & Window) =>
  new CalendarRangeChoice<R>(KEY, ['day', 'week', 'month'], 'month', w);

describe('CalendarRangeChoice', () => {
  it('opens on Month the first time', () => {
    expect(make(fakeWindow()).current).toBe('month');
  });

  it('keeps a range picked for the next visit', () => {
    const w = fakeWindow();
    make(w).current = 'week';
    expect(w.localStorage.getItem(KEY)).toBe('"week"');
    expect(make(w).current).toBe('week');
  });

  it("shows a range for this visit only, and doesn't keep it", () => {
    const w = fakeWindow();
    const r = make(w);
    r.show('day');
    expect(r.current).toBe('day');
    expect(r.picked).toBe('month');
    expect(w.localStorage.getItem(KEY)).not.toBe('"day"');
    r.reset();
    expect(r.current).toBe('month');
    r.show('day');
    expect(make(w).current).toBe('month');
  });

  it('a pick replaces what a visit showed', () => {
    const r = make(fakeWindow());
    r.show('day');
    r.current = 'week';
    expect(r.current).toBe('week');
    r.reset();
    expect(r.current).toBe('week');
  });

  it('falls back to Month on a stored range it no longer has', () => {
    const w = fakeWindow();
    w.localStorage.setItem(KEY, '"4day"');
    expect(make(w).current).toBe('month');
  });
});
