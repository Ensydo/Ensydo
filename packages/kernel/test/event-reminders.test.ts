import { describe, expect, it } from 'vitest';
import type { CalendarOccurrence } from '../src/types/calendar';
import {
  eventFireTimes,
  eventNotifyOf,
  eventReminders,
  isEventReminder,
  readEventReminders,
} from '@ensydo/kernel';
import type { EventReminder, NotifyingCalendar } from '../src/types/event-reminders';
import { deriveReminderKey, reminderToken } from '@ensydo/kernel';
import { eventSchedule, findReminder, scheduledReminders } from '@ensydo/kernel';

const at = (d: number, h: number, mi = 0) => new Date(2026, 11, d, h, mi).getTime();

const occ = (o: Partial<CalendarOccurrence> & { key: string }): CalendarOccurrence => ({
  uid: o.key,
  title: 'Standup',
  allDay: false,
  start: at(10, 14),
  end: at(10, 15),
  location: null,
  description: null,
  url: null,
  status: 'confirmed',
  joinUrl: null,
  ...o,
});

const cal = (notify: string, extra: Partial<NotifyingCalendar> = {}): NotifyingCalendar => ({
  id: 'c1',
  name: 'Work',
  notify,
  notifyAllDay: true,
  ...extra,
});

describe('eventNotifyOf', () => {
  it('reads unknown, missing and newer values as off', () => {
    expect(eventNotifyOf('30')).toBe('30');
    expect(eventNotifyOf('alarms')).toBe('alarms');
    expect(eventNotifyOf('15')).toBe('off');
    expect(eventNotifyOf(undefined)).toBe('off');
    expect(eventNotifyOf(null)).toBe('off');
  });
});

describe('eventFireTimes (Rv6Ratd8)', () => {
  const o = occ({ key: 'a', alarms: [-15, -15, -60] });

  it('fires a fixed time before the start, or at it', () => {
    expect(eventFireTimes(o, cal('10'))).toEqual([at(10, 13, 50)]);
    expect(eventFireTimes(o, cal('0'))).toEqual([at(10, 14)]);
    expect(eventFireTimes(o, cal('60'))).toEqual([at(10, 13)]);
  });

  it("fires by the event's own alarms, once each, sorted", () => {
    expect(eventFireTimes(o, cal('alarms'))).toEqual([at(10, 13), at(10, 13, 45)]);
    expect(eventFireTimes(occ({ key: 'b' }), cal('alarms'))).toEqual([]);
  });

  it('never fires when off or cancelled', () => {
    expect(eventFireTimes(o, cal('off'))).toEqual([]);
    expect(eventFireTimes(o, cal('bogus'))).toEqual([]);
    expect(eventFireTimes({ ...o, status: 'cancelled' }, cal('10'))).toEqual([]);
  });

  it('fires all-day events at 9:00 that day, by their alarms from midnight, or never', () => {
    const day = occ({ key: 'd', allDay: true, start: '2026-12-11', end: '2026-12-12' });
    expect(eventFireTimes(day, cal('30'))).toEqual([at(11, 9)]);
    expect(eventFireTimes(day, cal('0'))).toEqual([at(11, 9)]);
    // An alarm 15 hours before the day: 9:00 the day before
    expect(eventFireTimes({ ...day, alarms: [-900] }, cal('alarms'))).toEqual([at(10, 9)]);
    expect(eventFireTimes(day, cal('30', { notifyAllDay: false }))).toEqual([]);
  });
});

describe('eventReminders (Rv6Ratd8)', () => {
  const now = at(10, 12);
  const occurrences = [
    occ({ key: 'past', start: at(10, 11), end: at(10, 12) }),
    occ({ key: 'soon', title: 'Soon', start: at(10, 14), location: 'Room 1' }),
    occ({ key: 'later', title: 'Later', start: at(20, 9) }),
    occ({ key: 'far', start: at(10, 9) + 40 * 86_400_000 }),
    occ({ key: 'declined', start: at(11, 9) }),
  ];

  it('lists the coming ones of calendars that notify, nearest first, inside the horizon', () => {
    const out = eventReminders(
      [
        { calendar: cal('10'), occurrences },
        { calendar: cal('10', { id: 'hidden', hidden: true }), occurrences },
        { calendar: cal('off', { id: 'off' }), occurrences },
      ],
      now,
      35,
      (o) => o.key === 'declined',
    );
    expect(out.map((r) => r.id)).toEqual(['event:c1/soon', 'event:c1/later']);
    expect(out[0]).toEqual({
      id: 'event:c1/soon',
      at: at(10, 13, 50),
      title: 'Soon',
      allDay: false,
      start: at(10, 14),
      end: at(10, 15),
      calendar: 'Work',
      location: 'Room 1',
    });
    expect(out.every((r) => isEventReminder(r.id))).toBe(true);
  });

  it('keeps the nearest `max`', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      occ({ key: `e${i}`, start: at(11, 8 + i), end: at(11, 9 + i) }),
    );
    const out = eventReminders([{ calendar: cal('0'), occurrences: many }], now, 35, undefined, 3);
    expect(out.map((r) => r.id)).toEqual(['event:c1/e0', 'event:c1/e1', 'event:c1/e2']);
  });

  it('reads back what was kept, and nothing from a broken or foreign value', () => {
    const out = eventReminders([{ calendar: cal('10'), occurrences }], now, 35);
    expect(readEventReminders(JSON.stringify(out))).toEqual(out);
    expect(readEventReminders('not json')).toEqual([]);
    expect(readEventReminders('{"a":1}')).toEqual([]);
    expect(readEventReminders(null)).toEqual([]);
    expect(
      readEventReminders(
        JSON.stringify([
          { id: 'task-1', at: 1 },
          { id: 'event:x', at: 'no' },
        ]),
      ),
    ).toEqual([]);
  });
});

describe('long texts', () => {
  it("a series' long title and location are cut, not copied for each of its times", () => {
    const title = 'x'.repeat(1_000_000);
    const occurrences = Array.from({ length: 5_000 }, (_, i) =>
      occ({ key: `s/${i}`, title, location: title, start: at(10, 14) + i * 600_000 }),
    );
    const out = eventReminders([{ calendar: cal('10'), occurrences }], at(10, 12), 35);
    expect(out).toHaveLength(500);
    expect(out[0]).toMatchObject({ title: 'x'.repeat(1_000), location: 'x'.repeat(1_000) });
  });
});

describe('event reminders on the server (Rv6Ratd8)', () => {
  it('go up as opaque tokens beside the tasks, and only this device finds them back', async () => {
    const now = at(10, 12);
    const events = eventReminders(
      [
        {
          calendar: cal('10'),
          occurrences: [occ({ key: 'soon' }), occ({ key: 'gone', start: at(10, 11) })],
        },
      ],
      now - 3 * 3_600_000,
      35,
    );
    expect(events).toHaveLength(2);
    // Passed ones stay off the schedule
    const plain = scheduledReminders([], now, undefined, undefined, events);
    expect(plain.map((r) => r.item_id).filter(isEventReminder)).toEqual(['event:c1/soon']);
    expect(plain.find((r) => isEventReminder(r.item_id))?.space_id).toBe('');

    const key = await deriveReminderKey(new Uint8Array(32).fill(7));
    const schedule = await eventSchedule(events, key, now);
    expect(schedule).toHaveLength(1);
    const fire = at(10, 13, 50);
    const token = await reminderToken(key, 'event:c1/soon', fire);
    expect(schedule.some((r) => r.token === token)).toBe(true);
    expect(JSON.stringify(schedule)).not.toContain('soon');

    expect(await findReminder([], key, token, new Date(fire).toISOString(), null, events)).toEqual({
      spaceId: '',
      itemId: 'event:c1/soon',
    });
    // A device without the event (it didn't fetch the calendar) can't tell what it is
    expect(await findReminder([], key, token, fire, null, [])).toBeNull();
    // Nor another key
    const other = await deriveReminderKey(new Uint8Array(32).fill(8));
    expect(await findReminder([], other, token, fire, null, events)).toBeNull();
  });

  it('gives the server the nearest ones when there are too many', async () => {
    const now = at(10, 12);
    const event = (id: string, h: number) => ({ id, at: at(10, h) }) as EventReminder;
    const schedule = await eventSchedule(
      [event('event:c/late', 20), event('event:c/now', 12), event('event:c/soon', 13)],
      await deriveReminderKey(new Uint8Array(32).fill(7)),
      now,
      2,
    );
    expect(schedule.map((r) => +new Date(r.fire_at))).toEqual([at(10, 12), at(10, 13)]);
  });
});
