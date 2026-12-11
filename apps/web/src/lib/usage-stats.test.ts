import { beforeEach, describe, expect, it } from 'vitest';
import {
  askDue,
  choice,
  choose,
  DAYS_KEY,
  dayOf,
  DEVICE_KEY,
  note,
  pending,
  sent,
} from './usage-stats';

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const DAY = 86_400_000;
const now = new Date(2026, 11, 7, 15).getTime();

describe('anonymous usage statistics on the device (pYYOGHqD)', () => {
  let store: ReturnType<typeof memory>;
  beforeEach(() => (store = memory()));

  it('notes and sends nothing before a yes', () => {
    note(store, 'calendar', now);
    expect(store.map.size).toBe(0);
    expect(pending(store, 'web', now)).toBeNull();
    choose(store, false);
    note(store, 'calendar', now);
    expect(pending(store, 'web', now)).toBeNull();
  });

  it('a yes makes one random ID; the days go out under it, each event once a day', () => {
    choose(store, true, () => 'id-1');
    choose(store, true, () => 'id-2');
    expect(store.getItem(DEVICE_KEY)).toBe('id-1');
    note(store, 'active', now - DAY);
    note(store, 'calendar', now);
    note(store, 'calendar', now);
    note(store, 'active', now);
    expect(pending(store, 'android', now)).toEqual({
      device: 'id-1',
      platform: 'android',
      days: [
        { day: dayOf(now - DAY), events: ['active'] },
        { day: dayOf(now), events: ['calendar', 'active'] },
      ],
    });
  });

  it('a no forgets the ID and everything unsent', () => {
    choose(store, true, () => 'id-1');
    note(store, 'calendar', now);
    choose(store, false);
    expect(choice(store)).toBe('no');
    expect(store.getItem(DEVICE_KEY)).toBeNull();
    expect(store.getItem(DAYS_KEY)).toBeNull();
    // A yes later is a new device to the server.
    choose(store, true, () => 'id-2');
    expect(store.getItem(DEVICE_KEY)).toBe('id-2');
  });

  it('once sent, past days are done; today stays for later events', () => {
    choose(store, true, () => 'id-1');
    note(store, 'active', now - DAY);
    note(store, 'active', now);
    sent(store, pending(store, 'web', now)!, now);
    expect(pending(store, 'web', now)!.days).toEqual([{ day: dayOf(now), events: ['active'] }]);
  });

  it('keeps a week unsent at most (what the server takes)', () => {
    choose(store, true, () => 'id-1');
    note(store, 'active', now - 7 * DAY);
    note(store, 'active', now - 6 * DAY);
    expect(pending(store, 'web', now)!.days.map((d) => d.day)).toEqual([dayOf(now - 6 * DAY)]);
  });

  it('asks once, and not on the first day of use', () => {
    expect(askDue(store, now)).toBe(false);
    expect(askDue(store, now + 2 * 3600_000)).toBe(false);
    expect(askDue(store, now + DAY)).toBe(true);
    choose(store, false);
    expect(askDue(store, now + 2 * DAY)).toBe(false);
  });

  it('survives a broken store entry', () => {
    choose(store, true, () => 'id-1');
    store.setItem(DAYS_KEY, '{oops');
    expect(pending(store, 'web', now)).toBeNull();
    note(store, 'active', now);
    expect(pending(store, 'web', now)!.days).toHaveLength(1);
  });
});
