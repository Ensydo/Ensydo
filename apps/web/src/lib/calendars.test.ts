import type { CalendarOccurrence } from '@ensydo/kernel/calendar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  calendarDot,
  calendarError,
  coversDay,
  eventStartLabel,
  eventTime,
  eventTint,
  normalizeCalendarUrl,
} from './calendars';
import { formats } from './format.svelte';

beforeEach(() => {
  formats.time = '24';
});
afterEach(() => {
  formats.time = 'auto';
});

const DAY = '2026-10-29';
/** Local time on a day of October 2026 */
const at = (day: number, h: number, min = 0) => new Date(2026, 9, day, h, min).getTime();

const timed = (start: number, end: number) => ({ allDay: false, start, end }) as CalendarOccurrence;
const allDay = (start: string, end: string) => ({ allDay: true, start, end }) as CalendarOccurrence;

describe('calendarError', () => {
  it('says what went wrong for each code', () => {
    expect(calendarError('timeout')).toBe("The calendar's host took too long.");
    expect(calendarError('upstream:503')).toBe("The calendar's host refused (HTTP 503).");
    expect(calendarError('upstream')).toBe("The calendar's host refused (HTTP ?).");
    expect(calendarError('offline')).toBe("You're offline.");
    expect(calendarError('something_new')).toBe("Couldn't fetch the calendar.");
    expect(calendarError('')).toBe("Couldn't fetch the calendar.");
  });
});

describe('normalizeCalendarUrl', () => {
  it('takes http(s) links, webcal as https', () => {
    expect(normalizeCalendarUrl('  https://example.test/cal.ics ')).toBe(
      'https://example.test/cal.ics',
    );
    expect(normalizeCalendarUrl('webcal://example.test/a.ics')).toBe('https://example.test/a.ics');
    expect(normalizeCalendarUrl('WEBCALS://example.test/a.ics')).toBe('https://example.test/a.ics');
    expect(normalizeCalendarUrl('http://example.test/a')).toBe('http://example.test/a');
  });

  it('refuses anything else', () => {
    expect(normalizeCalendarUrl('ftp://example.test/a.ics')).toBeNull();
    expect(normalizeCalendarUrl('not a link')).toBeNull();
    expect(normalizeCalendarUrl('')).toBeNull();
  });
});

describe('calendar colours', () => {
  it('fall back to blue for colours it doesn’t know', () => {
    expect(calendarDot('nonsense')).toBe(calendarDot('blue'));
    expect(eventTint('nonsense')).toBe(eventTint('blue'));
    expect(calendarDot('red')).not.toBe(calendarDot('blue'));
  });
});

describe('eventTime', () => {
  it('shows a timed event’s start and end, or only its start without a length', () => {
    expect(eventTime(timed(at(29, 9), at(29, 9, 30)), DAY)).toBe('09:00–09:30');
    expect(eventTime(timed(at(29, 9), at(29, 9)), DAY)).toBe('09:00');
  });

  it('shows an event over several days by the part of it on the day', () => {
    const trip = timed(at(28, 18), at(30, 11));
    expect(eventTime(trip, '2026-10-28')).toBe('18:00–');
    expect(eventTime(trip, DAY)).toBe('all day');
    expect(eventTime(trip, '2026-10-30')).toBe('until 11:00');
    // Ending at midnight: the day before was its last.
    expect(eventTime(timed(at(29, 20), at(30, 0)), DAY)).toBe('20:00–00:00');
  });

  it('shows all-day events as all day, or until their last day', () => {
    expect(eventTime(allDay(DAY, '2026-10-30'), DAY)).toBe('all day');
    const week = allDay('2026-10-27', '2026-11-01');
    expect(eventTime(week, DAY)).toMatch(/^until .+/);
    expect(eventTime(week, '2026-10-31')).toBe('all day');
  });

  it('names the last day as it is from today, whichever day it’s seen from (aANPPMy5)', () => {
    const trip = allDay('2026-10-31', '2026-11-02');
    // The day after the one shown isn't "tomorrow"
    expect(eventTime(trip, '2026-10-31', DAY)).toBe('until Sunday');
    expect(eventTime(trip, '2026-10-31', '2026-10-31')).toBe('until Tomorrow');
    // Looked at later: over
    expect(eventTime(trip, '2026-10-31', '2026-11-02')).toBe('until Yesterday');
  });
});

describe('eventStartLabel and coversDay', () => {
  it('gives the start for timed events that begin on the day', () => {
    expect(eventStartLabel(timed(at(29, 14, 5), at(29, 15)), DAY)).toBe('14:05');
    expect(eventStartLabel(timed(at(28, 22), at(29, 2)), DAY)).toBeNull();
    expect(eventStartLabel(allDay(DAY, '2026-10-30'), DAY)).toBeNull();
  });

  it('puts all-day events and those across the day on top', () => {
    expect(coversDay(allDay(DAY, '2026-10-30'), DAY)).toBe(true);
    expect(coversDay(timed(at(28, 22), at(30, 2)), DAY)).toBe(true);
    expect(coversDay(timed(at(29, 9), at(29, 10)), DAY)).toBe(false);
  });
});
