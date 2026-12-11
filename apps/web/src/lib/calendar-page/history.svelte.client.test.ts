import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Svelte's client build (vitest project `client`): calendarHistory's effects run as in the app,
// over a browser history in miniature (entries with SvelteKit's page.state).

import { calendarHistory, type CalendarShown } from './history.svelte.js';

const at = $state({ state: {} as App.PageState });
const page = {
  get state() {
    return at.state;
  },
  set state(s: App.PageState) {
    at.state = s;
  },
  url: { pathname: '/calendar' },
};
const h = {
  page,
  entries: [{}] as App.PageState[],
  index: 0,
  go(n: number) {
    h.index += n;
    page.state = h.entries[h.index]!;
    flushSync();
  },
};
// (Read when used: the factories run before this file's own code.)
vi.mock('$app/state', () => ({
  get page() {
    return h.page;
  },
  navigating: { to: null },
}));
vi.mock('$app/navigation', () => ({
  pushState: (_url: string, state: App.PageState) => {
    h.entries.splice(h.index + 1, Infinity, state);
    h.index++;
    h.page.state = state;
  },
  replaceState: (_url: string, state: App.PageState) => {
    h.entries[h.index] = state;
    h.page.state = state;
  },
}));
vi.mock('#lib/back.svelte.js', () => ({
  afterClose: async (open: () => void) => setTimeout(open),
  backPending: () => false,
}));
vi.stubGlobal('document', { documentElement: { dataset: {} } });

let shown = $state<CalendarShown>({ range: 'week', anchor: '', picked: '' });
let phone = $state(false);
let stop = () => {};
/** The calendar opens on the entry shown */
function open() {
  stop = $effect.root(() =>
    calendarHistory(
      () => shown,
      (s) => (shown = { range: s.range, anchor: s.anchor, picked: s.picked }),
      () => phone,
    ),
  );
  flushSync();
}
/** The user shows something else */
async function choose(s: Partial<CalendarShown>) {
  shown = { ...shown, ...s };
  flushSync();
  await vi.runAllTimersAsync();
  flushSync();
}
const entry = () => h.entries[h.index]!.calendar;

beforeEach(() => {
  vi.useFakeTimers();
  h.entries = [{}];
  h.index = 0;
  page.state = {};
  page.url.pathname = '/calendar';
  shown = { range: 'week', anchor: '2026-11-02', picked: '2026-11-02' };
  phone = false;
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('calendarHistory', () => {
  it('makes each range chosen a step: Back shows the one before at its days, Forward again', async () => {
    open();
    await choose({ range: 'month' });
    await choose({ anchor: '2026-12-02' });
    await choose({ range: 'day', anchor: '2026-12-10' });
    // The week the calendar opened on, the month, the day: one entry each, one URL.
    expect(h.entries.map((e) => e.calendar?.range)).toEqual(['week', 'month', 'day']);
    h.go(-1);
    expect(shown).toEqual({ range: 'month', anchor: '2026-12-02', picked: '2026-11-02' });
    h.go(-1);
    expect(shown).toEqual({ range: 'week', anchor: '2026-11-02', picked: '2026-11-02' });
    h.go(1);
    h.go(1);
    expect(shown).toEqual({ range: 'day', anchor: '2026-12-10', picked: '2026-11-02' });
    // A new range after Back replaces what was ahead.
    h.go(-1);
    await choose({ range: 'week' });
    expect(h.entries.map((e) => e.calendar?.range)).toEqual(['week', 'month', 'week']);
  });

  it('keeps moving the days within a range in the entry shown, no step', async () => {
    open();
    await choose({ range: 'month' });
    await choose({ anchor: '2027-01-02' });
    await choose({ anchor: '2027-02-02' });
    expect(h.entries).toHaveLength(2);
    expect(entry()).toMatchObject({ range: 'month', anchor: '2027-02-02' });
  });

  it("changes nothing when a sheet's entry on top of a step is left", async () => {
    open();
    await choose({ range: 'month' });
    // A sheet opens (its entry carries the page's state, lib/back.svelte.ts) and the days move
    // under it; Back closes it.
    h.entries.push({ ...page.state, layers: [1] });
    h.go(1);
    await choose({ anchor: '2027-03-02' });
    h.go(-1);
    expect(shown).toMatchObject({ range: 'month', anchor: '2027-03-02' });
  });

  it("ignores an entry without the calendar's state (a task sheet's on phones)", async () => {
    open();
    await choose({ range: 'month' });
    h.entries.push({ sheet: true });
    h.go(1);
    expect(shown.range).toBe('month');
    h.go(-1);
    expect(shown.range).toBe('month');
  });

  it('is no step when the ranges in use change with the screen (a phone turned)', async () => {
    open();
    phone = true;
    await choose({ range: 'schedule' });
    expect(h.entries).toHaveLength(1);
  });

  it('shows the entry it opens on (Back from another view, a reload)', async () => {
    page.state = { calendar: { step: 7, range: 'month', anchor: '2026-09-01', picked: '' } };
    h.entries = [page.state];
    open();
    expect(shown).toEqual({ range: 'month', anchor: '2026-09-01', picked: '' });
  });

  it('makes no step once the calendar was left before it was pushed', async () => {
    open();
    shown = { ...shown, range: 'day' };
    flushSync();
    page.url.pathname = '/today';
    await vi.runAllTimersAsync();
    expect(h.entries).toHaveLength(1);
    expect(h.entries[0]!.calendar).toBeUndefined();
  });
});
