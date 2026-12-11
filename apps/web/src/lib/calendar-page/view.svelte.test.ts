import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLAN_HOURS, type PlanHours } from './plan-hours';

// Unit tests run Svelte's server build: deriveds are worked out on each read, effects don't run.

const synced = vi.hoisted(() => ({
  calendarHidden: { current: [] as string[] },
  planHours: { current: null as PlanHours | null },
}));
vi.mock('#lib/app.svelte.js', () => ({ app: { synced } }));
const TODAY = '2026-11-04'; // a Wednesday
vi.mock('#lib/workspace/workspace.svelte.js', () => ({
  getWorkspace: () => ({
    data: { view: { lists: [], habits: [], calendars: [], inbox: null }, coldAll: true },
    nav: { today: TODAY },
    shell: { phone: false },
    calendars: { between: () => [], declined: () => false },
  }),
}));
// (Back and forward through ranges: the router's, calendar-back e2e)
vi.mock('./history.svelte.js', () => ({ calendarHistory: () => {} }));
const { calendarPage } = await import('./view.svelte');

describe("Plan mode's free stretches", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T07:00`), toFake: ['Date'] });
    synced.planHours.current = null;
  });
  afterEach(() => vi.useRealTimers());

  const gaps = (day: string) => calendarPage(() => {}).gapsOn(day);

  it('fill a free day within its planning hours, 8:00 to 21:00 unless set', () => {
    expect(gaps('2026-11-06')).toEqual([{ start: 8 * 60, end: 21 * 60 }]);
    const hours = [...DEFAULT_PLAN_HOURS];
    hours[5] = { from: '10:00', to: '16:30' }; // Friday
    synced.planHours.current = hours;
    expect(gaps('2026-11-06')).toEqual([{ start: 10 * 60, end: 16 * 60 + 30 }]);
  });

  it('are none on a day switched off', () => {
    const hours = [...DEFAULT_PLAN_HOURS];
    hours[5] = null; // Friday
    synced.planHours.current = hours;
    expect(gaps('2026-11-06')).toEqual([]);
    // The other days keep theirs
    expect(gaps('2026-11-05')).toEqual([{ start: 8 * 60, end: 21 * 60 }]);
  });
});
