/**
 * Search finds calendar events (zwPKuwNj): the shown calendars' events whose title, location or
 * notes have every word typed (core's matcher, as tasks are found: case, accents, umlauts). A
 * repeating event is one hit, at its next occurrence (or its last one, once all are past): the
 * occurrences are what the calendars keep (Calendars, 30 days back to 400 ahead). Upcoming first,
 * soonest first; then past ones, the latest first.
 *
 * On the main thread, as the rest of search (the results are the next frame): each feed's texts
 * are folded once per parse (`indexOf`, kept with the occurrences array), not per keystroke, and
 * a series that shares its text is matched once, however many times it repeats.
 */
import { countMatchesIn, foldedForSearch, type SearchWord } from '@ensydo/kernel';
import type { CalendarOccurrence } from '@ensydo/kernel/calendar';
import { endMs, eventDay, eventStartLabel, startMs, withCalendar } from './calendars';
import { dayLabel } from './dates';
import type { Calendar } from './tasks';
import type { CalendarEvent } from './workspace/calendars.svelte';

type Folded = ReturnType<typeof foldedForSearch>;
/** One event's occurrences with the same text (an overridden one has its own) */
interface Entry {
  text: Folded;
  occurrences: CalendarOccurrence[];
}

/** Entries by uid, title, location and description, a map in a map for each */
type Group = Map<string | null, Group | Entry>;

const indexes = new WeakMap<readonly CalendarOccurrence[], Entry[]>();
function indexOf(all: readonly CalendarOccurrence[]): Entry[] {
  let index = indexes.get(all);
  if (index) return index;
  // By uid, then by each text itself: a series holds the same strings, so nothing's joined for
  // each of its occurrences
  const by: Group = new Map();
  index = [];
  for (const o of all) {
    if (o.status === 'cancelled') continue;
    let at = by;
    for (const key of [o.uid, o.title, o.location]) {
      let next = at.get(key) as Group | undefined;
      if (!next) at.set(key, (next = new Map()));
      at = next;
    }
    let e = at.get(o.description) as Entry | undefined;
    if (!e) {
      const text = [o.title, o.location, o.description].filter(Boolean).join('\n');
      at.set(o.description, (e = { text: foldedForSearch(text), occurrences: [] }));
      index.push(e);
    }
    e.occurrences.push(o);
  }
  indexes.set(all, index);
  return index;
}

/** Folds the shown calendars' texts ahead of the first keystroke, in an idle moment per feed (as
 *  search opens) */
export function prepareEventSearchIdle(
  calendars: readonly Calendar[],
  occurrences: ReadonlyMap<string, readonly CalendarOccurrence[]>,
) {
  const idle = (fn: () => void) =>
    'requestIdleCallback' in window ? requestIdleCallback(fn) : setTimeout(fn, 1);
  for (const c of calendars) if (!c.hidden) idle(() => indexOf(occurrences.get(c.id) ?? []));
}

const hasAll = (t: Folded, words: SearchWord[]) =>
  words.every((w) => countMatchesIn(t, [w], 1) > 0);

export function searchEvents(
  calendars: readonly Calendar[],
  occurrences: ReadonlyMap<string, readonly CalendarOccurrence[]>,
  words: SearchWord[],
  now: number,
  limit: number,
): CalendarEvent[] {
  if (!words.length) return [];
  /** Per calendar and event: the one to show, and whether it's still to come (or under way) */
  const best = new Map<string, { event: CalendarEvent; ahead: boolean }>();
  for (const calendar of calendars) {
    if (calendar.hidden) continue;
    for (const entry of indexOf(occurrences.get(calendar.id) ?? [])) {
      if (!hasAll(entry.text, words)) continue;
      const key = `${calendar.id}\n${entry.occurrences[0]!.uid}`;
      for (const o of entry.occurrences) {
        const ahead = endMs(o) > now;
        const had = best.get(key);
        const better =
          !had ||
          (ahead && !had.ahead) ||
          (ahead === had.ahead &&
            (ahead ? startMs(o) < startMs(had.event) : startMs(o) > startMs(had.event)));
        if (better) best.set(key, { event: withCalendar(o, calendar), ahead });
      }
    }
  }
  const all = [...best.values()];
  const by = (a: CalendarEvent, b: CalendarEvent) => startMs(a) - startMs(b);
  return [
    ...all
      .filter((x) => x.ahead)
      .map((x) => x.event)
      .sort(by),
    ...all
      .filter((x) => !x.ahead)
      .map((x) => x.event)
      .sort((a, b) => by(b, a)),
  ].slice(0, limit);
}

/** When it is, for its row: "Tomorrow 09:00", "Friday", "3 Dec" (all-day ones without a time) */
export function eventWhen(o: CalendarOccurrence, today: string): string {
  const day = eventDay(o);
  const time = eventStartLabel(o, day);
  return time ? `${dayLabel(day, today)} ${time}` : dayLabel(day, today);
}

export { eventDay };
