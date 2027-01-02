import type { HistoryEvent } from '@ensydo/kernel';
import type { CalendarOccurrence } from '@ensydo/kernel/calendar';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The app in German (NRcqH8CU): the language is read once, as the module loads.
type HistoryNames = Parameters<typeof import('./history').describe>[1];

let dates: typeof import('./dates');
let history: typeof import('./history');
let calendars: typeof import('./calendars');

beforeAll(async () => {
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'ensydo:language' ? 'de' : null),
  });
  dates = await import('./dates');
  history = await import('./history');
  calendars = await import('./calendars');
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('in German', () => {
  it('writes today, tomorrow and yesterday small inside a sentence, a weekday with a capital', () => {
    const today = '2026-10-12';
    expect(dates.dayLabel('2026-10-13', today)).toBe('Morgen');
    expect(dates.dayInText('2026-10-12', today)).toBe('heute');
    expect(dates.dayInText('2026-10-13', today)).toBe('morgen');
    expect(dates.dayInText('2026-10-11', today)).toBe('gestern');
    expect(dates.dayInText('2026-10-15', today)).toBe('Donnerstag');
  });

  it('says until when an event over several days goes, from today (aANPPMy5)', () => {
    const trip = { allDay: true, start: '2026-10-14', end: '2026-10-16' } as CalendarOccurrence;
    expect(calendars.eventTime(trip, '2026-10-14', '2026-10-12')).toBe('bis Donnerstag');
    expect(calendars.eventTime(trip, '2026-10-14', '2026-10-14')).toBe('bis morgen');
  });

  it('puts German quotation marks around names in the activity', () => {
    const renamed = {
      id: 'e1',
      item: 't',
      user: 'u',
      at: 0,
      on: 'list',
      kind: 'edited',
      field: 'name',
      old: 'Arbeit',
      new: 'Büro',
    } as unknown as HistoryEvent;
    const names = { listName: () => null } as unknown as HistoryNames;
    expect(history.describe(renamed, names).detail).toBe('„Arbeit“ → „Büro“');
  });
});
