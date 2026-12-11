import { navigating, page } from '$app/state';
import { pushState, replaceState } from '$app/navigation';
import { untrack } from 'svelte';
import { afterClose, backPending } from '#lib/back.svelte.js';

/** What the calendar shows in one of its history entries (`page.state.calendar`, without `step`) */
export type CalendarShown = { range: string; anchor: string; picked: string };

let count = 0;
/** A step's ID: unique across reloads too (the entries outlive the page) */
const newStep = () => Date.now() * 1000 + (++count % 1000);

const same = (a: CalendarShown, b: CalendarShown) =>
  a.range === b.range && a.anchor === b.anchor && a.picked === b.picked;

/**
 * Back and Forward go through the calendar's ranges (Q9FGMnfs): a range chosen (Day, Week, Month;
 * on phones Schedule, Day, 3 days, Month) is a history entry of its own, same URL, the range and
 * the days shown in `page.state.calendar`; Back shows the range before, at the days it showed
 * then, and from the first one leaves the calendar. Moving within a range (earlier/later, Today,
 * a day picked in the small month) only updates the entry shown. Each entry has a step ID: one
 * landed on with another step than the one shown is shown; a sheet's or dialog's entry on top
 * carries its step along, so closing it changes nothing. Call from calendarPage.
 *
 * `shown` reads what the calendar shows, `show` shows an entry's (a range the device's size
 * doesn't have stays as it is), `phone` which ranges are in use (switching between them isn't a
 * step).
 */
export function calendarHistory(
  shown: () => CalendarShown,
  show: (s: CalendarShown) => void,
  phone: () => boolean,
) {
  /** The step shown: the entry's it came from, or none yet (an entry from before the first) */
  let current: number | null = null;
  let last: CalendarShown | null = null;
  let lastPhone = false;
  /** Steps whose entry is still to be pushed */
  let pushing = 0;
  let queue = Promise.resolve();
  let alive = true;
  $effect(() => () => (alive = false));

  // Back or Forward to an entry of another step (or opening the calendar on one: Back from
  // another view, a reload): show what it showed.
  $effect(() => {
    const s = page.state.calendar;
    untrack(() => {
      if (!s || pushing || s.step === current) return;
      current = s.step;
      show(s);
      last = shown();
      lastPhone = phone();
    });
  });

  // A range chosen: a new step. The days moving: the entry shown follows.
  $effect(() => {
    const now = shown();
    const ph = phone();
    untrack(() => {
      const before = last;
      const switched = before !== null && ph === lastPhone && now.range !== before.range;
      last = now;
      lastPhone = ph;
      if (switched) step(before, now);
      else keep(now);
    });
  });

  /** Writes what's shown into the entry of the step shown (not into a task sheet's on top) */
  function keep(now: CalendarShown) {
    const s = page.state.calendar;
    if (pushing || current === null || s?.step !== current || same(s, now)) return;
    // (A Back or a navigation on its way: its entry isn't the one landed on.)
    if (backPending() || navigating.to) return;
    replaceState('', { ...page.state, calendar: { step: current, ...now } });
  }

  /**
   * For tests: `data-stepping` on <html> while a step's entry is still to be pushed (a Back before
   * it would leave the entry under it); the e2e's goBack and goForward wait for it.
   */
  function mark() {
    if (pushing) document.documentElement.dataset.stepping = '';
    else delete document.documentElement.dataset.stepping;
  }

  function step(before: CalendarShown, now: CalendarShown) {
    const path = page.url.pathname;
    pushing++;
    mark();
    queue = queue.then(
      () =>
        new Promise<void>(
          (done) =>
            // After a menu the range was picked in has left its entry (the phone bar's Tools).
            void afterClose(() => {
              try {
                // Gone meanwhile (the calendar left, a task opened): no step.
                if (!alive || page.url.pathname !== path) return;
                // The entry left: what it showed, under its step (a new one for the first).
                const from = current ?? newStep();
                replaceState('', { ...page.state, calendar: { step: from, ...before } });
                current = newStep();
                // (Without the sheets' and dialogs' entries: theirs is the one under it.)
                const state = { ...page.state, calendar: { step: current, ...(last ?? now) } };
                delete state.layers;
                pushState('', state);
              } finally {
                pushing--;
                mark();
                done();
              }
            }),
        ),
    );
  }
}
