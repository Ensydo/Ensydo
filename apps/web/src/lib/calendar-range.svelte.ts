import { PersistedState } from 'runed';
import { CalendarRangeChoice } from './calendar-range-choice.svelte';
import { MediaQuery } from 'svelte/reactivity';
import { prefs } from './prefs.svelte';
import type { PhoneRange } from './calendar-layout';

/**
 * Phones: the calendar's range (Schedule, Day, 3 days, Week or Month). Shared by the calendar's
 * month menu and the phone bar's Tools card, which offers the same ranges.
 */
export const phoneRange = new CalendarRangeChoice<PhoneRange>(
  'ensydo:calendar-phone-range',
  ['schedule', 'day', '3day', 'week', 'month'],
  'month',
);

/**
 * Pixels an hour in the time grid, as pinched or Ctrl+scrolled on this device (vIohy5ee); the
 * grid never goes below all 24 hours on screen or above `ZOOM_MAX`.
 */
export const phoneZoom = new PersistedState<number>('ensydo:calendar-phone-zoom', 50);
export const deskZoom = new PersistedState<number>('ensydo:calendar-zoom', 44);
export const ZOOM_MAX = 110;

/** Plan mode: To schedule, booked hours and free time show (P; phones: the month menu's switch) */
export const calendarPlan = $state({ on: false });

/**
 * Desktop: what the calendar shows now, for its sidebar (CalendarSidebar): the
 * day it's at, the days shown (`to` exclusive; none in the month), how to go to a day, and how
 * to add a task on the day shown (the column's New task, as T).
 */
export const calendarView = $state<{
  anchor: string;
  from: string | null;
  to: string | null;
  jump: ((day: string) => void) | null;
  add: (() => void) | null;
}>({ anchor: '', from: null, to: null, jump: null, add: null });

/**
 * Phones: + dragged over the calendar (MobileNav asks, the calendar answers and shows where the
 * new task would go). `aim` gets what's under the finger (+ itself left out) and says which spot
 * that is, as a key that changes with it (a tick for each new one), or null: none there.
 * `drop` opens the new task at the spot aimed at last; `clear` forgets it.
 */
export const calendarDrop: {
  aim: ((x: number, y: number, under: Element[]) => string | null) | null;
  drop: (() => void) | null;
  clear: (() => void) | null;
} = { aim: null, drop: null, clear: null };

/** Wide enough for the calendar's column beside a week (at 1100 px every title was cut short).
 * In rem: lib/breakpoints.ts */
const wide = new MediaQuery('(width >= 75rem)', true);
/** Opened by hand while the window is narrow */
const narrow = $state({ open: false });

/**
 * Desktop: whether the calendar's column is out (JzEIUm07). Its setting (`prefs.calendarSidebar`)
 * as before, but in a window narrower than 1200 px it folds away by itself, until opened there
 * by hand; folding it there leaves the setting on, so it's back once the window is wide again.
 */
export const calendarColumn = {
  get current() {
    return prefs.calendarSidebar.current && (wide.current || narrow.open);
  },
  set current(v: boolean) {
    if (wide.current) prefs.calendarSidebar.current = v;
    else {
      narrow.open = v;
      if (v) prefs.calendarSidebar.current = true;
    }
  },
};
