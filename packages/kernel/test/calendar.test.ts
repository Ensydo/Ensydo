import { describe, expect, it } from 'vitest';
import {
  CalendarParseError,
  parseCalendar,
  toIcs,
  zonedTimeToEpoch,
} from '@ensydo/kernel/calendar';

const ics = (...lines: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...lines, 'END:VCALENDAR', ''].join(
    '\r\n',
  );

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const local = (y: number, m: number, d: number, h = 0, mi = 0) =>
  new Date(y, m - 1, d, h, mi).getTime();
const WIDE = { from: utc(2020, 1, 1), to: utc(2030, 1, 1) };

const BERLIN = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Berlin',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

describe('zonedTimeToEpoch', () => {
  it('converts plain times', () => {
    expect(zonedTimeToEpoch(2026, 7, 1, 12, 0, 0, 'Europe/Berlin')).toBe(utc(2026, 7, 1, 10));
    expect(zonedTimeToEpoch(2026, 1, 1, 12, 0, 0, 'Europe/Berlin')).toBe(utc(2026, 1, 1, 11));
    expect(zonedTimeToEpoch(2026, 7, 1, 12, 0, 0, 'America/New_York')).toBe(utc(2026, 7, 1, 16));
    expect(zonedTimeToEpoch(2026, 7, 1, 12, 0, 0, 'Asia/Kolkata')).toBe(utc(2026, 7, 1, 6, 30));
  });

  it('moves times in a DST gap forward', () => {
    // 2026-03-29 02:30 does not exist in Berlin (02:00 -> 03:00)
    expect(zonedTimeToEpoch(2026, 3, 29, 2, 30, 0, 'Europe/Berlin')).toBe(utc(2026, 3, 29, 1, 30));
  });

  it('takes the first of two in a DST overlap', () => {
    // 2026-10-25 02:30 happens twice in Berlin; the first is still CEST
    expect(zonedTimeToEpoch(2026, 10, 25, 2, 30, 0, 'Europe/Berlin')).toBe(
      utc(2026, 10, 25, 0, 30),
    );
  });

  it('returns null for an unknown zone', () => {
    expect(zonedTimeToEpoch(2026, 1, 1, 0, 0, 0, 'Nowhere/Land')).toBeNull();
  });
});

describe('parseCalendar', () => {
  it('reads a Google-style export', () => {
    const text = ics(
      'X-WR-CALNAME:Team',
      'X-APPLE-CALENDAR-COLOR:#0088cc',
      ...BERLIN,
      'BEGIN:VEVENT',
      'UID:weekly@google.com',
      'DTSTART;TZID=Europe/Berlin:20261005T100000',
      'DTEND;TZID=Europe/Berlin:20261005T110000',
      'RRULE:FREQ=WEEKLY;COUNT=4',
      'EXDATE;TZID=Europe/Berlin:20261012T100000',
      'SUMMARY:Standup',
      'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:weekly@google.com',
      'RECURRENCE-ID;TZID=Europe/Berlin:20261019T100000',
      'DTSTART;TZID=Europe/Berlin:20261020T140000',
      'DTEND;TZID=Europe/Berlin:20261020T150000',
      'SUMMARY:Standup (moved)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:trip@google.com',
      'DTSTART;VALUE=DATE:20261030',
      'DTEND;VALUE=DATE:20261102',
      'SUMMARY:Trip',
      'LOCATION:Hamburg\\, Germany',
      'END:VEVENT',
    );
    const cal = parseCalendar(text, WIDE);
    expect(cal.name).toBe('Team');
    expect(cal.color).toBe('#0088cc');
    expect(cal.occurrences.map((o) => [o.key, o.title, o.start, o.end])).toEqual([
      [
        'weekly@google.com/2026-10-05T08:00:00.000Z',
        'Standup',
        utc(2026, 10, 5, 8),
        utc(2026, 10, 5, 9),
      ],
      // 2026-10-12 is excluded, 10-19 moved to 10-20 14:00 (CEST)
      [
        'weekly@google.com/2026-10-19T08:00:00.000Z',
        'Standup (moved)',
        utc(2026, 10, 20, 12),
        utc(2026, 10, 20, 13),
      ],
      // 10-26 is after the DST change: 10:00 CET = 09:00Z
      [
        'weekly@google.com/2026-10-26T09:00:00.000Z',
        'Standup',
        utc(2026, 10, 26, 9),
        utc(2026, 10, 26, 10),
      ],
      ['trip@google.com', 'Trip', '2026-10-30', '2026-11-02'],
    ]);
    expect(cal.occurrences[0]!.joinUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect(cal.occurrences[0]!.allDay).toBe(false);
    const trip = cal.occurrences[3]!;
    expect(trip.allDay).toBe(true);
    expect(trip.location).toBe('Hamburg, Germany');
    expect(trip.joinUrl).toBeNull();
  });

  it('reads an Outlook-style event with a Windows time zone and a Teams link', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:outlook-1',
      'DTSTART;TZID=W. Europe Standard Time:20260715T090000',
      'DTEND;TZID=W. Europe Standard Time:20260715T093000',
      'SUMMARY:Sync',
      'DESCRIPTION:Join: <https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x>\\nBye',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:outlook-2',
      'DTSTART;TZID=Pacific Standard Time:20260715T090000',
      'DTEND;TZID=Pacific Standard Time:20260715T100000',
      'SUMMARY:West',
      'END:VEVENT',
    );
    const [a, b] = parseCalendar(text, WIDE).occurrences;
    expect(a!.start).toBe(utc(2026, 7, 15, 7));
    expect(a!.end).toBe(utc(2026, 7, 15, 7, 30));
    expect(a!.joinUrl).toBe(
      'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x',
    );
    expect(b!.start).toBe(utc(2026, 7, 15, 16));
  });

  it('lists the attendees who declined, by address (vIohy5ee)', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:invite-1',
      'DTSTART:20260715T090000Z',
      'DTEND:20260715T100000Z',
      'SUMMARY:Review',
      'ORGANIZER:mailto:boss@example.com',
      'ATTENDEE;CN=Me;PARTSTAT=DECLINED:mailto:Me@Example.com',
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:boss@example.com',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:other@example.com',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:plain-1',
      'DTSTART:20260716T090000Z',
      'DTEND:20260716T100000Z',
      'SUMMARY:Alone',
      'END:VEVENT',
    );
    const [a, b] = parseCalendar(text, WIDE).occurrences;
    expect(a!.declinedBy).toEqual(['me@example.com']);
    expect(b!.declinedBy).toEqual([]);
  });

  it('keeps 09:00 local across the DST change at the end of October', () => {
    const text = ics(
      ...BERLIN,
      'BEGIN:VEVENT',
      'UID:dst',
      'DTSTART;TZID=Europe/Berlin:20261016T090000',
      'DTEND;TZID=Europe/Berlin:20261016T100000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'SUMMARY:Weekly',
      'END:VEVENT',
    );
    const starts = parseCalendar(text, WIDE).occurrences.map((o) => o.start);
    expect(starts).toEqual([utc(2026, 10, 16, 7), utc(2026, 10, 23, 7), utc(2026, 10, 30, 8)]);
  });

  it('handles Berlin repeats without a VTIMEZONE (IANA fallback)', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:dst2',
      'DTSTART;TZID=Europe/Berlin:20261016T090000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'END:VEVENT',
    );
    const starts = parseCalendar(text, WIDE).occurrences.map((o) => o.start);
    expect(starts).toEqual([utc(2026, 10, 16, 7), utc(2026, 10, 23, 7), utc(2026, 10, 30, 8)]);
  });

  it('treats floating times as local and Z times as UTC', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:float',
      'DTSTART:20260601T093000',
      'DTEND:20260601T103000',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:zulu',
      'DTSTART:20260601T093000Z',
      'DTEND:20260601T103000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:unknown',
      'DTSTART;TZID=Not/AZone:20260601T093000',
      'END:VEVENT',
    );
    const byUid = Object.fromEntries(parseCalendar(text, WIDE).occurrences.map((o) => [o.uid, o]));
    expect(byUid.float!.start).toBe(local(2026, 6, 1, 9, 30));
    expect(byUid.float!.end).toBe(local(2026, 6, 1, 10, 30));
    expect(byUid.zulu!.start).toBe(utc(2026, 6, 1, 9, 30));
    expect(byUid.unknown!.start).toBe(local(2026, 6, 1, 9, 30));
  });

  it('uses DURATION when DTEND is missing, else all-day +1 day or zero length', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:dur',
      'DTSTART:20260601T090000Z',
      'DURATION:PT1H30M',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:none',
      'DTSTART:20260601T090000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:day',
      'DTSTART;VALUE=DATE:20260601',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:days',
      'DTSTART;VALUE=DATE:20260601',
      'DURATION:P3D',
      'END:VEVENT',
    );
    const o = Object.fromEntries(parseCalendar(text, WIDE).occurrences.map((x) => [x.uid, x]));
    expect(o.dur!.end).toBe(utc(2026, 6, 1, 10, 30));
    expect(o.none!.end).toBe(o.none!.start);
    expect(o.day!.end).toBe('2026-06-02');
    expect(o.days!.end).toBe('2026-06-04');
  });

  it('drops an occurrence cancelled by an override but keeps plain cancelled events', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:series',
      'DTSTART:20261001T090000Z',
      'DTEND:20261001T100000Z',
      'RRULE:FREQ=DAILY;COUNT=3',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:series',
      'RECURRENCE-ID:20261002T090000Z',
      'DTSTART:20261002T090000Z',
      'DTEND:20261002T100000Z',
      'STATUS:CANCELLED',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:plain',
      'DTSTART:20261001T120000Z',
      'STATUS:CANCELLED',
      'SUMMARY:Gone',
      'END:VEVENT',
    );
    const occ = parseCalendar(text, WIDE).occurrences;
    expect(occ.filter((o) => o.uid === 'series').map((o) => o.start)).toEqual([
      utc(2026, 10, 1, 9),
      utc(2026, 10, 3, 9),
    ]);
    expect(occ.find((o) => o.uid === 'plain')!.status).toBe('cancelled');
  });

  it('shows tentative status and finds Zoom links in the location', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:z',
      'DTSTART:20261001T090000Z',
      'STATUS:TENTATIVE',
      'LOCATION:https://us02web.zoom.us/j/123456789?pwd=abc.',
      'END:VEVENT',
    );
    const o = parseCalendar(text, WIDE).occurrences[0]!;
    expect(o.status).toBe('tentative');
    expect(o.joinUrl).toBe('https://us02web.zoom.us/j/123456789?pwd=abc');
  });

  it('filters by window, including events that overlap its edges', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:before',
      'DTSTART:20261001T080000Z',
      'DTEND:20261001T090000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:overlap',
      'DTSTART:20261001T085000Z',
      'DTEND:20261001T091000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:inside',
      'DTSTART:20261001T095000Z',
      'DTEND:20261001T101000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:after',
      'DTSTART:20261001T100000Z',
      'DTEND:20261001T110000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:allday',
      'DTSTART;VALUE=DATE:20260930',
      'DTEND;VALUE=DATE:20261001',
      'END:VEVENT',
    );
    const win = { from: utc(2026, 10, 1, 9), to: utc(2026, 10, 1, 10) };
    const uids = parseCalendar(text, win).occurrences.map((o) => o.uid);
    expect(uids).toEqual(['overlap', 'inside']);
    const day = { from: local(2026, 9, 30), to: local(2026, 10, 1) };
    expect(parseCalendar(text, day).occurrences.map((o) => o.uid)).toContain('allday');
    const next = { from: local(2026, 10, 1), to: local(2026, 10, 2) };
    expect(parseCalendar(text, next).occurrences.map((o) => o.uid)).not.toContain('allday');
  });

  it('expands a long-running series only inside the window', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:d',
      'DTSTART:20120101T090000Z',
      'RRULE:FREQ=DAILY',
      'END:VEVENT',
    );
    const win = { from: utc(2026, 10, 1), to: utc(2026, 10, 4) };
    expect(parseCalendar(text, win).occurrences).toHaveLength(3);
  });

  it('caps the number of occurrences', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:d',
      'DTSTART:20261001T090000Z',
      'RRULE:FREQ=DAILY',
      'END:VEVENT',
    );
    const cal = parseCalendar(text, WIDE, { maxOccurrences: 10 });
    expect(cal.occurrences).toHaveLength(10);
    expect(cal.occurrences[9]!.start).toBe(utc(2026, 10, 10, 9));
  });

  it('survives a runaway rule', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:s',
      'DTSTART:20100101T090000Z',
      'RRULE:FREQ=SECONDLY',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:ok',
      'DTSTART:20261001T090000Z',
      'END:VEVENT',
    );
    const cal = parseCalendar(text, { from: utc(2026, 1, 1), to: utc(2026, 12, 1) });
    expect(cal.occurrences.map((o) => o.uid)).toContain('ok');
  });

  it('honours UNTIL given in UTC for a zoned event', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:u',
      'DTSTART;TZID=Europe/Berlin:20261001T090000',
      'RRULE:FREQ=DAILY;UNTIL=20261003T070000Z',
      'END:VEVENT',
    );
    expect(parseCalendar(text, WIDE).occurrences).toHaveLength(3);
  });

  it('expands all-day repeats and RDATE', () => {
    const text = ics(
      'BEGIN:VEVENT',
      'UID:a',
      'DTSTART;VALUE=DATE:20261001',
      'RRULE:FREQ=MONTHLY;COUNT=2',
      'RDATE;VALUE=DATE:20261215',
      'END:VEVENT',
    );
    const o = parseCalendar(text, WIDE).occurrences;
    expect(o.map((x) => [x.key, x.start, x.end])).toEqual([
      ['a/2026-10-01', '2026-10-01', '2026-10-02'],
      ['a/2026-11-01', '2026-11-01', '2026-11-02'],
      ['a/2026-12-15', '2026-12-15', '2026-12-16'],
    ]);
  });

  it('tolerates folded lines, LF, a missing END:VCALENDAR and junk', () => {
    const text = [
      'BEGIN:VCALENDAR',
      'X-UNKNOWN;FOO=bar:baz',
      'garbage without a colon',
      'BEGIN:VEVENT',
      'UID:f',
      'DTSTART:20261001T090000Z',
      'SUMMARY:A very long ti',
      ' tle that was folded',
      'DESCRIPTION:<p>Hello</p>',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:bad',
      'DTSTART:not-a-date',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:nostart',
      'SUMMARY:x',
      'END:VEVENT',
    ].join('\n');
    const occ = parseCalendar(text, WIDE).occurrences;
    expect(occ).toHaveLength(1);
    expect(occ[0]!.title).toBe('A very long title that was folded');
    expect(occ[0]!.description).toBe('<p>Hello</p>');
  });

  it('throws CalendarParseError for other input', () => {
    expect(() => parseCalendar('<html>nope</html>', WIDE)).toThrow(CalendarParseError);
    expect(() => parseCalendar('', WIDE)).toThrow(CalendarParseError);
  });
});

describe('event details (Rv6Ratd8)', () => {
  const invite = (...extra: string[]) =>
    parseCalendar(
      ics(
        'BEGIN:VEVENT',
        'UID:inv',
        'DTSTART:20261203T130000Z',
        'DTEND:20261203T140000Z',
        'SUMMARY:Design review',
        ...extra,
        'END:VEVENT',
      ),
      WIDE,
    ).occurrences[0]!;

  it('reads the organizer and the guests with their answers, not rooms', () => {
    const o = invite(
      'ORGANIZER;CN=Anna Weber:mailto:Anna@Corp.com',
      'ATTENDEE;CN=Anna Weber;PARTSTAT=ACCEPTED:mailto:anna@corp.com',
      'ATTENDEE;CN=Ben K.;PARTSTAT=ACCEPTED:mailto:ben@corp.com',
      'ATTENDEE;PARTSTAT=TENTATIVE:mailto:me@example.com',
      'ATTENDEE;PARTSTAT=DECLINED:mailto:carl@corp.com',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:dana@corp.com',
      'ATTENDEE;CUTYPE=ROOM;CN=Room 3.12:mailto:room@corp.com',
    );
    expect(o.organizer).toEqual({ name: 'Anna Weber', email: 'anna@corp.com' });
    expect(o.attendees!.map((a) => [a.email, a.status, a.organizer])).toEqual([
      ['anna@corp.com', 'yes', true],
      ['ben@corp.com', 'yes', false],
      ['me@example.com', 'maybe', false],
      ['carl@corp.com', 'no', false],
      ['dana@corp.com', 'pending', false],
    ]);
    expect(o.attendees![1]!.name).toBe('Ben K.');
    expect(o.declinedBy).toEqual(['carl@corp.com']);
  });

  it('has no guests or organizer when the file names none', () => {
    const o = invite();
    expect(o.organizer).toBeNull();
    expect(o.attendees).toEqual([]);
    expect(o.free).toBe(false);
    expect(o.geo).toBeNull();
    expect(o.attachments).toEqual([]);
    expect(o.alarms).toEqual([]);
  });

  it('reads free time, an exact spot and attachment links', () => {
    const o = invite(
      'TRANSP:TRANSPARENT',
      'GEO:52.52;13.405',
      'ATTACH;FILENAME=q4-plan.pdf:https://drive.example.com/file/abc',
      'ATTACH:https://files.example.com/docs/Agenda%20Q4.docx',
      'ATTACH;ENCODING=BASE64;VALUE=BINARY:SGVsbG8=',
      'ATTACH:ftp://old.example.com/x',
    );
    expect(o.free).toBe(true);
    expect(o.geo).toEqual({ lat: 52.52, lon: 13.405 });
    expect(o.attachments).toEqual([
      { url: 'https://drive.example.com/file/abc', name: 'q4-plan.pdf' },
      { url: 'https://files.example.com/docs/Agenda%20Q4.docx', name: 'Agenda Q4.docx' },
    ]);
  });

  it("takes Apple's structured location for the spot", () => {
    const o = invite('X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Office:geo:48.137,11.575');
    expect(o.geo).toEqual({ lat: 48.137, lon: 11.575 });
  });

  it('reads its own alarms as minutes from the start', () => {
    const o = invite(
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT10M',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:AUDIO',
      'TRIGGER;RELATED=END:-PT5M',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:EMAIL',
      'TRIGGER:-P1D',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER;VALUE=DATE-TIME:20261203T120000Z',
      'END:VALARM',
    );
    // -10, end-5 = +55, absolute 12:00 = -60; the email one isn't ours
    expect(o.alarms).toEqual([-60, -10, 55]);
  });

  it('finds Proton Meet, Jitsi, Whereby and GoTo links, and CONFERENCE first', () => {
    expect(
      invite('DESCRIPTION:Join Proton Meet: https://meet.proton.me/join/id-1#pwd').joinUrl,
    ).toBe('https://meet.proton.me/join/id-1#pwd');
    expect(invite('LOCATION:https://meet.jit.si/OurRoom').joinUrl).toBe(
      'https://meet.jit.si/OurRoom',
    );
    expect(invite('URL:https://whereby.com/team').joinUrl).toBe('https://whereby.com/team');
    expect(invite('DESCRIPTION:https://meet.goto.com/123456789').joinUrl).toBe(
      'https://meet.goto.com/123456789',
    );
    expect(
      invite(
        'CONFERENCE;VALUE=URI;FEATURE=PHONE:tel:+4930123',
        'CONFERENCE;VALUE=URI;FEATURE=VIDEO;LABEL=Join:https://video.example.org/r/1',
        'DESCRIPTION:https://zoom.us/j/1',
      ).joinUrl,
    ).toBe('https://video.example.org/r/1');
  });

  it("shares a series' details across its occurrences", () => {
    const cal = parseCalendar(
      ics(
        'BEGIN:VEVENT',
        'UID:s',
        'DTSTART:20261201T090000Z',
        'DURATION:PT30M',
        'RRULE:FREQ=DAILY;COUNT=3',
        'SUMMARY:Standup',
        'ATTENDEE;PARTSTAT=ACCEPTED:mailto:a@x.org',
        'END:VEVENT',
      ),
      WIDE,
    );
    expect(cal.occurrences).toHaveLength(3);
    expect(cal.occurrences[2]!.attendees).toBe(cal.occurrences[0]!.attendees);
  });

  it('keeps the whole texts of every occurrence, however much they add up to', () => {
    const join = `https://zoom.us/j/123456789?pwd=${'x'.repeat(250)}`;
    const notes = `Agenda ${'words '.repeat(2_000)} ${join}`;
    const { occurrences } = parseCalendar(
      ics(
        'BEGIN:VEVENT',
        'UID:s',
        'DTSTART:20100101T090000Z',
        'DURATION:PT30M',
        'RRULE:FREQ=DAILY',
        `SUMMARY:${'Standup '.repeat(50)}`,
        `LOCATION:${join}`,
        `DESCRIPTION:${notes}`,
        'ORGANIZER:mailto:o@x.org',
        'ATTENDEE;PARTSTAT=DECLINED:mailto:a@x.org',
        'GEO:52.5;13.4',
        'ATTACH:https://example.com/a.pdf',
        'END:VEVENT',
      ),
      { from: utc(2020, 1, 1), to: utc(2030, 1, 1) },
    );
    expect(occurrences.length).toBeGreaterThan(3_600);
    // 40 MB of notes in all, were they not one event's
    expect(occurrences.length * notes.length).toBeGreaterThan(40_000_000);
    const [first, last] = [occurrences[0]!, occurrences.at(-1)!];
    expect(last).toEqual({ ...first, key: last.key, start: last.start, end: last.end });
    expect(last.start).toBe((first.start as number) + (occurrences.length - 1) * 86_400_000);
    expect([last.description, last.location, last.joinUrl]).toEqual([notes, join, join]);
    for (const k of [
      'declinedBy',
      'organizer',
      'attendees',
      'geo',
      'attachments',
      'alarms',
    ] as const)
      expect(last[k]).toBe(first[k]);
  });
});

describe('toIcs (Rv6Ratd8)', () => {
  it('writes events that parse back the same', () => {
    const text = toIcs(
      [
        {
          uid: 't1@ensydo',
          title: 'Call, with; commas',
          allDay: false,
          start: utc(2026, 12, 3, 13),
          end: utc(2026, 12, 3, 14),
          location: 'Room 3',
          description: 'Line one\nLine two',
          url: 'https://example.com/x',
        },
        { uid: 't2@ensydo', title: 'Trip', allDay: true, start: '2026-12-24', end: '2026-12-24' },
      ],
      utc(2026, 12, 1),
    );
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(text).toContain('METHOD:PUBLISH\r\n');
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    const back = parseCalendar(text, WIDE).occurrences;
    expect(back[0]).toMatchObject({
      uid: 't1@ensydo',
      title: 'Call, with; commas',
      start: utc(2026, 12, 3, 13),
      end: utc(2026, 12, 3, 14),
      location: 'Room 3',
      description: 'Line one\nLine two',
      url: 'https://example.com/x',
    });
    // An all-day event without a later end lasts its day
    expect(back[1]).toMatchObject({ allDay: true, start: '2026-12-24', end: '2026-12-25' });
  });

  it('leaves out links that are not web links', () => {
    const text = toIcs([
      {
        uid: 'u',
        title: 'X',
        allDay: true,
        start: '2026-01-01',
        end: '2026-01-02',
        url: 'javascript:1',
      },
    ]);
    expect(text).not.toContain('URL');
  });
});
