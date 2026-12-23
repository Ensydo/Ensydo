import type { CalendarOccurrence } from '@ensydo/kernel/calendar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eventDay, eventWhen, searchEvents } from './search-events';
import { queryWords } from './search-hits';
import { formats } from './format.svelte';
import type { Calendar } from './tasks';

beforeEach(() => {
  formats.time = '24';
});
afterEach(() => {
  formats.time = 'auto';
});

/** Local time on a day of November 2026 */
const at = (day: number, h: number, min = 0) => new Date(2026, 10, day, h, min).getTime();
const NOW = at(27, 12);
const TODAY = '2026-11-27';

const cal = (id: string, hidden = false) =>
  ({ id, name: id, url: '', color: 'blue', hidden }) as unknown as Calendar;

let n = 0;
function ev(
  p: Partial<CalendarOccurrence> & { title: string; start: number | string },
): CalendarOccurrence {
  const uid = p.uid ?? `e${n++}`;
  const allDay = typeof p.start === 'string';
  return {
    key: `${uid}/${String(p.start)}`,
    uid,
    allDay,
    end: allDay ? p.start : (p.start as number) + 3_600_000,
    location: null,
    description: null,
    url: null,
    status: 'confirmed',
    joinUrl: null,
    ...p,
  };
}

const find = (
  q: string,
  occ: Record<string, CalendarOccurrence[]>,
  cals = Object.keys(occ).map((id) => cal(id)),
  limit = 10,
) =>
  searchEvents(cals, new Map(Object.entries(occ)), queryWords(q), NOW, limit).map((e) => [
    e.calendar.id,
    e.title,
    e.start,
  ]);

describe('searchEvents', () => {
  it('finds events by title, location or notes, every word somewhere', () => {
    const occ = {
      work: [
        ev({ title: 'Dentist', start: at(28, 9) }),
        ev({ title: 'Standup', start: at(28, 10), location: 'Room Zürich' }),
        ev({ title: 'Lunch', start: at(29, 12), description: 'Bring the slides' }),
      ],
    };
    expect(find('dentist', occ)).toEqual([['work', 'Dentist', at(28, 9)]]);
    // (Accents and case as tasks are found)
    expect(find('zurich', occ)).toEqual([['work', 'Standup', at(28, 10)]]);
    expect(find('lunch slides', occ)).toEqual([['work', 'Lunch', at(29, 12)]]);
    expect(find('lunch zurich', occ)).toEqual([]);
    expect(find('', occ)).toEqual([]);
  });

  it('shows a repeating event once, at its next occurrence', () => {
    const occ = {
      work: [21, 28, 35].map((d) => ev({ uid: 'weekly', title: 'Yoga', start: at(d, 18) })),
    };
    // (Nov 21 is past, Nov 28 next, then Dec 5)
    expect(find('yoga', occ)).toEqual([['work', 'Yoga', at(28, 18)]]);
  });

  it('puts what is coming first (soonest first), then what is past (latest first)', () => {
    const occ = {
      work: [
        ev({ title: 'Review old', start: at(20, 9) }),
        ev({ title: 'Review later', start: at(30, 9) }),
        ev({ title: 'Review recent', start: at(26, 9) }),
        ev({ title: 'Review soon', start: at(28, 9) }),
        // Under way now: still ahead
        ev({ title: 'Review now', start: at(27, 11, 30) }),
      ],
    };
    expect(find('review', occ).map((r) => r[1])).toEqual([
      'Review now',
      'Review soon',
      'Review later',
      'Review recent',
      'Review old',
    ]);
    expect(find('review', occ, undefined, 2).map((r) => r[1])).toEqual([
      'Review now',
      'Review soon',
    ]);
  });

  it('a past repeating event shows at its last occurrence', () => {
    const occ = {
      work: [10, 17, 24].map((d) => ev({ uid: 'r', title: 'Retro', start: at(d, 15) })),
    };
    expect(find('retro', occ)).toEqual([['work', 'Retro', at(24, 15)]]);
  });

  it('leaves out hidden calendars and cancelled events; the same UID in two calendars is two', () => {
    const occ = {
      a: [ev({ uid: 'x', title: 'Party', start: at(29, 20) })],
      b: [ev({ uid: 'x', title: 'Party', start: at(29, 20) })],
      c: [ev({ title: 'Party', start: at(30, 20) })],
      d: [ev({ title: 'Party', start: at(30, 21), status: 'cancelled' })],
    };
    expect(find('party', occ, [cal('a'), cal('b'), cal('c', true), cal('d')])).toEqual([
      ['a', 'Party', at(29, 20)],
      ['b', 'Party', at(29, 20)],
    ]);
    // …with their own keys, as the calendar's views key them (VavkN6mq)
    const keys = searchEvents(
      [cal('a'), cal('b')],
      new Map(Object.entries(occ)),
      queryWords('party'),
      NOW,
      10,
    ).map((e) => e.key);
    expect(new Set(keys).size).toBe(2);
  });

  it('finds a repeating event by an occurrence whose title was changed, at that occurrence', () => {
    const occ = {
      work: [
        ev({ uid: 's', title: 'Sync', start: at(28, 9) }),
        ev({ uid: 's', title: 'Sync with Anna', start: at(29, 9) }),
        ev({ uid: 's', title: 'Sync', start: at(30, 9) }),
      ],
    };
    expect(find('anna', occ)).toEqual([['work', 'Sync with Anna', at(29, 9)]]);
    // Both texts match "sync": still one hit, the next occurrence
    expect(find('sync', occ)).toEqual([['work', 'Sync', at(28, 9)]]);
  });

  it('an event under way that began days ago is still ahead, shown at its start', () => {
    const occ = { work: [ev({ title: 'Conference', start: at(25, 9), end: at(29, 17) })] };
    const [hit] = searchEvents(
      [cal('work')],
      new Map(Object.entries(occ)),
      queryWords('conf'),
      NOW,
      5,
    );
    expect(hit!.start).toBe(at(25, 9));
    expect(eventWhen(hit!, TODAY)).toBe('Nov 25 09:00');
    // (Before what has ended; a new feed is a new array, as Calendars parses one)
    const more = { work: [...occ.work, ev({ title: 'Conference prep', start: at(26, 9) })] };
    expect(find('conference', more).map((r) => r[1])).toEqual(['Conference', 'Conference prep']);
  });

  it('reads each text a few times at most, though all events share one UID', () => {
    let reads = 0;
    const work = Array.from({ length: 1_000 }, (_, i) =>
      Object.defineProperty(
        ev({ uid: 'same', title: 'Talk', start: at(28, 9) + i }),
        'description',
        {
          get: () => (reads++, `Part ${i}`),
        },
      ),
    );
    expect(find('999', { work })).toHaveLength(1);
    expect(reads).toBeLessThan(10_000);
  });

  it('takes all-day events, by their day', () => {
    const occ = { home: [ev({ title: 'Holiday', start: '2026-12-24', end: '2026-12-27' })] };
    expect(find('holiday', occ)).toEqual([['home', 'Holiday', '2026-12-24']]);
  });
});

describe('eventWhen', () => {
  it('says the day, and the time of a timed event', () => {
    expect(eventWhen(ev({ title: 'a', start: at(28, 9) }), TODAY)).toBe('Tomorrow 09:00');
    expect(eventWhen(ev({ title: 'a', start: at(27, 14, 30) }), TODAY)).toBe('Today 14:30');
    expect(eventWhen(ev({ title: 'a', start: '2026-12-24', end: '2026-12-25' }), TODAY)).toBe(
      'Dec 24',
    );
    expect(eventDay(ev({ title: 'a', start: at(28, 23) }))).toBe('2026-11-28');
  });
});
