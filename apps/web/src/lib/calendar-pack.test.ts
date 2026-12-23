import { serialize } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { parseCalendar } from '@ensydo/kernel/calendar';
import { pack, unpack } from './calendar-pack';

const window = { from: Date.UTC(2026, 0, 1), to: Date.UTC(2027, 1, 1) };
const agenda = `Agenda https://example.com/notes?id=1 ${'é'.repeat(8_000)}`;
const meeting = (i: number, notes = agenda) =>
  [
    'BEGIN:VEVENT',
    `UID:m${i}`,
    `DTSTART:20260101T${String(8 + i).padStart(2, '0')}0000Z`,
    'DURATION:PT30M',
    'RRULE:FREQ=DAILY',
    `SUMMARY:Meeting ${i}`,
    `DESCRIPTION:${notes} ${i}`,
    'ATTENDEE;PARTSTAT=DECLINED:mailto:ada@example.com',
    'END:VEVENT',
  ].join('\r\n');
const read = (...events: string[]) =>
  parseCalendar(['BEGIN:VCALENDAR', ...events, 'END:VCALENDAR', ''].join('\r\n'), window);

describe('a parsed calendar out of the worker', () => {
  it('is the same as before, whole texts and all', () => {
    const parsed = read(...Array.from({ length: 13 }, (_, i) => meeting(i)));
    expect(parsed.occurrences).toHaveLength(5_000);
    expect(parsed.occurrences.every((o) => o.description?.startsWith(agenda))).toBe(true);
    const back = unpack(structuredClone(pack(parsed)));
    expect(back).toEqual(parsed);
    expect(back.occurrences[4_999]!.location).toBeNull();
  });

  it("holds an event's texts and details once, however often it repeats", () => {
    const { occurrences } = read(meeting(1));
    const shared = ['declinedBy', 'attendees', 'attachments', 'alarms'] as const;
    for (const o of occurrences) for (const k of shared) expect(o[k]).toBe(occurrences[0]![k]);
    const size = (notes: string) => serialize(pack(read(meeting(1, notes)))).length;
    // (UTF-16: twice its length)
    expect(size(agenda) - size('')).toBeLessThan(3 * agenda.length);
  });
});
