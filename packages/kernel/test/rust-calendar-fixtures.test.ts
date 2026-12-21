import { readFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { parseCalendar, toIcs, zonedTimeToEpoch } from '@ensydo/kernel/calendar';
import type { ParsedCalendar } from '../src/types/calendar';
import { calendarContentHash } from '@ensydo/kernel';

/**
 * The Rust kernel's calendar fixtures (crates/ensydo-kernel, `calendar`): what the TS core's
 * calendar.ts (on ical.js) read from listed calendar files and from seeded random repeating
 * events (RRULE, RDATE, EXDATE, overrides, in zones with and without a VTIMEZONE), in two host
 * zones, plus toIcs, zonedTimeToEpoch and calendarContentHash. The kernel, through its WASM
 * build, must give the same, except where ical.js got a rule wrong (`icalJsBug`, as
 * `ical_js_bug` in crates/ensydo-kernel/src/calendar/tests.rs). The fixture is ical.js's: with
 * the TS core gone, nothing writes it again.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/calendar.fixture.json`;

/** The rules ical.js reads wrong and the kernel keeps to RFC 5545 for (tests.rs `ical_js_bug`) */
function icalJsBug(name: string): boolean {
  const rule = name.includes(': ') ? name.slice(name.indexOf(': ') + 2) : name;
  return (
    rule.includes('BYWEEKNO') ||
    (rule.includes('FREQ=HOURLY') && rule.includes('BYHOUR')) ||
    (rule.startsWith('date ') && rule.includes('BYHOUR')) ||
    rule.includes('BYMONTH=2;BYMONTHDAY=31')
  );
}

const ZONES = ['Europe/Berlin', 'America/New_York'];
const WINDOW = { from: Date.UTC(2020, 0, 1), to: Date.UTC(2030, 0, 1) };

const ics = (...lines: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...lines, 'END:VCALENDAR', ''].join(
    '\r\n',
  );

const BERLIN = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Berlin',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/** A zone only this file defines: US rules under a made-up name, with an old rule that ended */
const CUSTOM = [
  'BEGIN:VTIMEZONE',
  'TZID:Custom Eastern',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0500',
  'TZOFFSETTO:-0400',
  'DTSTART:19870405T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU;UNTIL=20060402T070000Z',
  'END:DAYLIGHT',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0500',
  'TZOFFSETTO:-0400',
  'DTSTART:20070311T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0400',
  'TZOFFSETTO:-0500',
  'DTSTART:20071104T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/** A fixed zone with RDATE onsets and no rules */
const RDATES = [
  'BEGIN:VTIMEZONE',
  'TZID:Island',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0530',
  'TZOFFSETTO:+0545',
  'DTSTART:20000101T000000',
  'RDATE:20000101T000000,20260601T000000',
  'END:STANDARD',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0545',
  'TZOFFSETTO:+0630',
  'DTSTART:20250301T000000',
  'RDATE:20250301T000000',
  'END:DAYLIGHT',
  'END:VTIMEZONE',
];

const event = (...lines: string[]) => [
  'BEGIN:VEVENT',
  'DTSTAMP:20260101T000000Z',
  ...lines,
  'END:VEVENT',
];

/** Listed files: what calendar.test.ts covers and the corners around it */
const FILES: { name: string; ics: string; max?: number; window?: { from: number; to: number } }[] =
  [
    {
      name: 'google export',
      ics: ics(
        'X-WR-CALNAME:Team \\, Calendar',
        'X-APPLE-CALENDAR-COLOR:#ff0000',
        ...BERLIN,
        ...event(
          'UID:weekly@google.com',
          'DTSTART;TZID=Europe/Berlin:20260302T100000',
          'DTEND;TZID=Europe/Berlin:20260302T110000',
          'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=6',
          'EXDATE;TZID=Europe/Berlin:20260316T100000',
          'SUMMARY:Standup\\; daily',
          'LOCATION:Room 1\\, floor 2',
          'DESCRIPTION:Join: https://meet.google.com/abc-defg-hij\\nThanks',
          'ORGANIZER;CN=Ann:mailto:Ann@Example.com',
          'ATTENDEE;CN=Ann;PARTSTAT=ACCEPTED:mailto:ann@example.com',
          'ATTENDEE;CN="Bob, Jr.";PARTSTAT=DECLINED:mailto:BOB@example.com',
          'ATTENDEE;PARTSTAT=TENTATIVE:mailto:cy@example.com',
          'ATTENDEE:mailto:dee@example.com',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:-PT15M',
          'END:VALARM',
          'BEGIN:VALARM',
          'ACTION:AUDIO',
          'TRIGGER;RELATED=END:PT5M',
          'END:VALARM',
          'BEGIN:VALARM',
          'ACTION:EMAIL',
          'TRIGGER:-P1D',
          'END:VALARM',
        ),
        ...event(
          'UID:weekly@google.com',
          'RECURRENCE-ID;TZID=Europe/Berlin:20260309T100000',
          'DTSTART;TZID=Europe/Berlin:20260309T140000',
          'DTEND;TZID=Europe/Berlin:20260309T150000',
          'SUMMARY:Standup (moved)',
        ),
        ...event(
          'UID:weekly@google.com',
          'RECURRENCE-ID;TZID=Europe/Berlin:20260323T100000',
          'DTSTART;TZID=Europe/Berlin:20260323T100000',
          'STATUS:CANCELLED',
        ),
      ),
    },
    {
      name: 'outlook windows zone',
      ics: ics(
        'BEGIN:VTIMEZONE',
        'TZID:W. Europe Standard Time',
        'BEGIN:STANDARD',
        'DTSTART:16010101T030000',
        'TZOFFSETFROM:+0200',
        'TZOFFSETTO:+0100',
        'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10',
        'END:STANDARD',
        'BEGIN:DAYLIGHT',
        'DTSTART:16010101T020000',
        'TZOFFSETFROM:+0100',
        'TZOFFSETTO:+0200',
        'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3',
        'END:DAYLIGHT',
        'END:VTIMEZONE',
        ...event(
          'UID:outlook-1',
          'DTSTART;TZID=W. Europe Standard Time:20260325T090000',
          'DTEND;TZID=W. Europe Standard Time:20260325T093000',
          'RRULE:FREQ=DAILY;UNTIL=20260402T070000Z',
          'SUMMARY:Daily',
          'X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/abc',
          'TRANSP:TRANSPARENT',
        ),
        ...event(
          'UID:outlook-2',
          'DTSTART;TZID=Pacific Standard Time:20260310T090000',
          'DURATION:PT1H30M',
          'SUMMARY:Windows name, no VTIMEZONE',
        ),
        ...event(
          'UID:outlook-3',
          'DTSTART;TZID=/mozilla.org/20070129_1/America/New_York:20260308T013000',
          'DTEND;TZID=/mozilla.org/20070129_1/America/New_York:20260308T033000',
          'SUMMARY:Mozilla zone over the gap',
        ),
      ),
    },
    {
      name: 'custom and rdate zones',
      ics: ics(
        ...CUSTOM,
        ...RDATES,
        ...event(
          'UID:custom-1',
          'DTSTART;TZID=Custom Eastern:20250301T090000',
          'DTEND;TZID=Custom Eastern:20250301T100000',
          'RRULE:FREQ=WEEKLY;COUNT=8',
          'SUMMARY:Across the US change',
        ),
        ...event(
          'UID:custom-2',
          'DTSTART;TZID=Custom Eastern:20051001T090000',
          'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU,1MO',
          'SUMMARY:Old rule years',
        ),
        ...event(
          'UID:island',
          'DTSTART;TZID=Island:20250215T120000',
          'RRULE:FREQ=MONTHLY;BYMONTHDAY=15;COUNT=20',
          'SUMMARY:Island',
        ),
        ...event(
          'UID:gap',
          'DTSTART;TZID=Custom Eastern:20260308T023000',
          'DTEND;TZID=Custom Eastern:20260308T033000',
          'SUMMARY:In the gap',
        ),
        ...event(
          'UID:overlap',
          'DTSTART;TZID=Custom Eastern:20261101T013000',
          'DTEND;TZID=Custom Eastern:20261101T023000',
          'SUMMARY:In the overlap',
        ),
      ),
      window: { from: Date.UTC(2000, 0, 1), to: Date.UTC(2030, 0, 1) },
    },
    {
      name: 'all day, floating, utc, durations',
      ics: ics(
        ...event('UID:a1', 'DTSTART;VALUE=DATE:20260401', 'SUMMARY:One day'),
        ...event(
          'UID:a2',
          'DTSTART;VALUE=DATE:20260401',
          'DTEND;VALUE=DATE:20260404',
          'RRULE:FREQ=MONTHLY;COUNT=3',
          'RDATE;VALUE=DATE:20260420,20260401',
          'SUMMARY:Three days',
        ),
        ...event('UID:a3', 'DTSTART:20260329T013000', 'DTEND:20260329T033000', 'SUMMARY:Floating'),
        ...event('UID:a4', 'DTSTART:20260329T013000Z', 'DURATION:P1DT2H', 'SUMMARY:UTC'),
        ...event(
          'UID:a5',
          'DTSTART;VALUE=DATE:20260401',
          'DURATION:P2D',
          'SUMMARY:All-day duration',
        ),
        ...event(
          'UID:a6',
          'DTSTART:20260401T100000Z',
          'DTEND:20260401T090000Z',
          'SUMMARY:Ends early',
        ),
        ...event(
          'UID:a7',
          'DTSTART;VALUE=DATE:20260401',
          'DTEND:20260402T100000Z',
          'SUMMARY:Mixed types',
        ),
        ...event('UID:a8', 'DTSTART:20260401T100000Z', 'DURATION:PT0S', 'SUMMARY:Zero'),
        ...event('UID:a9', 'DTSTART;TZID=Unknown/Zone:20260401T100000', 'SUMMARY:Unknown zone'),
        ...event('UID:a10', 'DTSTART;TZID=UTC:20260401T100000', 'SUMMARY:UTC by name'),
        ...event('SUMMARY:No uid', 'DTSTART:20260402T100000Z'),
        ...event('UID:a11', 'SUMMARY:No start'),
        ...event('UID:a12', 'DTSTART:20260403T100000Z', 'STATUS:TENTATIVE', 'SUMMARY:Maybe'),
        ...event('UID:a13', 'DTSTART:20260403T100000Z', 'STATUS:CANCELLED', 'SUMMARY:Off'),
        ...event('UID:a13', 'DTSTART:20260403T100000Z', 'SUMMARY:Same uid twice'),
      ),
    },
    {
      name: 'details',
      ics: ics(
        ...event(
          'UID:d1',
          'DTSTART:20260501T100000Z',
          'SUMMARY:Details',
          'URL:https://example.com/e?a=1',
          'GEO:52.52;13.405',
          'ATTACH;FILENAME=Agenda.pdf:https://example.com/agenda.pdf',
          'ATTACH:https://example.com/files/Notes%20one.txt',
          'ATTACH:ftp://example.com/x',
          'ATTACH;VALUE=BINARY;ENCODING=BASE64:SGVsbG8=',
          'X-GOOGLE-CONFERENCE:https://meet.google.com/xyz-abcd-efg',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER;VALUE=DATE-TIME:20260501T080000Z',
          'END:VALARM',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:-P1W',
          'END:VALARM',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:-PT15M',
          'END:VALARM',
        ),
        ...event(
          'UID:d2',
          'DTSTART:20260502T100000Z',
          'SUMMARY:Apple place',
          'LOCATION:Somewhere',
          'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Home:geo:48.1,11.5',
          'DESCRIPTION:Call https://zoom.us/j/123456789?pwd=abc. or (https://example.zoom.us/j/1)',
          'ORGANIZER:mailto:org@example.com',
          'ATTENDEE;CN=Org;PARTSTAT=ACCEPTED:mailto:ORG@example.com',
        ),
        ...event(
          'UID:d3',
          'DTSTART:20260503T100000Z',
          'SUMMARY:Webex in location',
          'LOCATION:https://acme.webex.com/meet/someone',
          'GEO:91;0',
        ),
      ),
    },
    {
      name: 'overrides, delegates and odd zones',
      ics: ics(
        ...BERLIN,
        ...event(
          'UID:o1',
          'DTSTART;TZID=:20260601T100000Z',
          'SUMMARY:Empty TZID with Z',
          'ATTENDEE;MEMBER="mailto:a@x.com","mailto:b@x.com";PARTSTAT=DECLINED;CN=Bob:mailto:bob@x.com',
          'ATTENDEE;DELEGATED-FROM="mailto:c@x.com";PARTSTAT=ACCEPTED:mailto:dee@x.com',
        ),
        ...event('UID:o2', 'DTSTART;TZID=:20260601T100000', 'SUMMARY:Empty TZID'),
        ...event(
          'UID:o3',
          'RECURRENCE-ID;TZID=Europe/Berlin:20260602T100000',
          'DTSTART;TZID=Europe/Berlin:20260602T110000',
          'STATUS:CANCELLED',
          'SUMMARY:Cancelled override, no master',
        ),
        ...event(
          'UID:o4',
          'RECURRENCE-ID;TZID=Europe/Berlin:20260603T100000',
          'DTSTART;TZID=Europe/Berlin:20260603T120000',
          'SUMMARY:Override, no master',
        ),
        ...event('UID:same', 'DTSTART:20260604T100000Z', 'SUMMARY:Same start A'),
        ...event('UID:same', 'DTSTART:20260604T100000Z', 'SUMMARY:Same start B'),
        ...event('UID:123@google.com', 'DTSTART:20260604T100000Z', 'SUMMARY:Short uid'),
        ...event('UID:1234@google.com', 'DTSTART:20260604T100000Z', 'SUMMARY:Long uid'),
        ...event('UID:Apple-1', 'DTSTART:20260604T100000Z', 'SUMMARY:Upper'),
        ...event('UID:apple-1', 'DTSTART:20260604T100000Z', 'SUMMARY:Lower'),
        ...event(
          'UID:o5',
          'DTSTART;VALUE=DATE:20260610',
          'RRULE:FREQ=WEEKLY;COUNT=4',
          'EXDATE;VALUE=DATE:20260624',
          'SUMMARY:All-day series',
        ),
        ...event(
          'UID:o5',
          'RECURRENCE-ID;VALUE=DATE:20260617',
          'DTSTART;VALUE=DATE:20260618',
          'DTEND;VALUE=DATE:20260620',
          'SUMMARY:All-day series, moved',
        ),
        ...event(
          'UID:o6',
          'DTSTART;TZID=Europe/Berlin:20260601T090000',
          'RRULE:FREQ=DAILY;COUNT=5',
          'SUMMARY:This and future',
        ),
        ...event(
          'UID:o6',
          'RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Berlin:20260603T090000',
          'DTSTART;TZID=Europe/Berlin:20260603T150000',
          'SUMMARY:This and future, moved',
        ),
        ...event(
          'UID:o7',
          'DTSTART:20260605T100000Z',
          'RRULE:FREQ=DAILY;COUNT=99999999999999999999;INTERVAL=1000',
        ),
      ),
    },
    {
      name: 'folded, LF, no END',
      ics: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:f1',
        'DTSTART:20260601T100000Z',
        'SUMMARY:A long summary that is folded',
        '  across two lines',
        'DESCRIPTION:Ünïcödé',
        'END:VEVENT',
        '',
      ].join('\n'),
    },
    {
      name: 'retry after a bad line',
      ics: ics(
        ...event('UID:r1', 'DTSTART:20260601T100000Z', 'SUMMARY:Good', 'X-BROKEN'),
        'garbage line',
      ),
    },
    {
      name: 'bad rule fails the file',
      ics: ics(...event('UID:b1', 'DTSTART:20260601T100000Z', 'RRULE:FREQ=WEEKLY;BYDAY=XX')),
    },
    { name: 'not a calendar', ics: 'BEGIN:VCARD\r\nEND:VCARD\r\n' },
    { name: 'empty', ics: '' },
    {
      name: 'cap and window',
      ics: ics(
        ...event(
          'UID:c1',
          'DTSTART:20200101T000000Z',
          'DTEND:20200101T010000Z',
          'RRULE:FREQ=DAILY',
        ),
        ...event(
          'UID:c2',
          'DTSTART:20260601T000000Z',
          'DTEND:20260601T000001Z',
          'RRULE:FREQ=SECONDLY',
        ),
        ...event(
          'UID:c3',
          'DTSTART:20191231T230000Z',
          'DTEND:20200101T010000Z',
          'SUMMARY:Over from',
        ),
      ),
      max: 50,
      window: { from: Date.UTC(2026, 5, 1), to: Date.UTC(2026, 5, 3) },
    },
  ];

/** mulberry32: the same rules on every run */
function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Seeded random repeating events: one file each, in one of several kinds of zone */
function randomFiles(count: number) {
  const r = prng(20261214);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const some = <T>(xs: readonly T[], n: number) =>
    Array.from({ length: n }, () => pick(xs)).filter((x, i, a) => a.indexOf(x) === i);
  const out: { name: string; ics: string; max: number }[] = [];
  for (let i = 0; i < count; i++) {
    const freq = pick([
      'YEARLY',
      'YEARLY',
      'MONTHLY',
      'MONTHLY',
      'MONTHLY',
      'WEEKLY',
      'WEEKLY',
      'WEEKLY',
      'DAILY',
      'DAILY',
      'HOURLY',
      'MINUTELY',
    ]);
    const parts = [`FREQ=${freq}`];
    if (r() < 0.3) parts.push(`INTERVAL=${int(2, 4)}`);
    const ord = () => pick([1, 2, 3, 4, -1, -2, 5, 0]);
    const byDay = () =>
      some(DAYS, int(1, 3))
        .map((d) => {
          const o = freq === 'MONTHLY' || freq === 'YEARLY' ? ord() : 0;
          return `${o ? o : ''}${d}`;
        })
        .join(',');
    if (freq === 'WEEKLY' && r() < 0.6) parts.push(`BYDAY=${byDay()}`);
    if (freq === 'MONTHLY') {
      const k = int(0, 3);
      if (k === 0) parts.push(`BYDAY=${byDay()}`);
      if (k === 1)
        parts.push(`BYMONTHDAY=${some([1, 15, 28, 29, 30, 31, -1, -2], int(1, 2)).join(',')}`);
      if (k === 2) {
        parts.push(`BYDAY=${some(['MO', 'TU', 'WE', 'TH', 'FR'], int(2, 5)).join(',')}`);
        parts.push(`BYSETPOS=${pick([1, -1, 2, '1,-1'])}`);
      }
    }
    if (freq === 'YEARLY') {
      const k = int(0, 4);
      if (k === 0)
        parts.push(
          `BYMONTH=${some([1, 2, 3, 6, 10, 11, 12], int(1, 2)).join(',')}`,
          `BYDAY=${byDay()}`,
        );
      if (k === 1) parts.push(`BYMONTH=${pick([2, 3, 10])}`, `BYMONTHDAY=${pick([1, 29, -1, 31])}`);
      if (k === 2) parts.push(`BYYEARDAY=${some([1, 60, 100, 200, -1, 366], int(1, 2)).join(',')}`);
      if (k === 3)
        parts.push(
          `BYWEEKNO=${some([1, 10, 20, 52, 53, -1], int(1, 2)).join(',')}`,
          `BYDAY=${pick(['MO', 'TH', 'SU'])}`,
        );
    }
    if (freq === 'DAILY' && r() < 0.4) parts.push(`BYDAY=${some(DAYS, int(1, 4)).join(',')}`);
    if (freq === 'DAILY' && r() < 0.2) parts.push(`BYMONTH=${some([3, 10, 11], 2).join(',')}`);
    if (freq === 'HOURLY' && r() < 0.5)
      parts.push(`BYHOUR=${some([0, 1, 2, 3, 9, 17, 23], int(1, 3)).join(',')}`);
    if (freq === 'MINUTELY') parts.push(`INTERVAL=${pick([15, 30, 90, 720])}`);
    if ((freq === 'DAILY' || freq === 'WEEKLY') && r() < 0.2)
      parts.push(`BYHOUR=${some([2, 8, 14], 2).join(',')}`, `BYMINUTE=${pick([0, 30])}`);
    if (r() < 0.15) parts.push(`WKST=${pick(DAYS)}`);

    // ical.js crawls through sub-daily rules on dates (up to its 100,000 steps): no use here
    const kinds = ['vtimezone', 'iana', 'custom', 'utc', 'floating', 'date', 'date'] as const;
    const kind = freq === 'HOURLY' || freq === 'MINUTELY' ? pick(kinds.slice(0, 5)) : pick(kinds);
    const y = pick([2024, 2025, 2026, 2027]);
    const mo = pick([1, 2, 3, 3, 3, 6, 10, 10, 11, 12]);
    const d = int(1, 31);
    const day = new Date(Date.UTC(y, mo - 1, d));
    const ymd = `${day.getUTCFullYear()}${pad(day.getUTCMonth() + 1)}${pad(day.getUTCDate())}`;
    const time = `T${pad(pick([0, 1, 2, 2, 3, 9, 12, 23]))}${pad(pick([0, 30]))}00`;
    const zone =
      kind === 'vtimezone'
        ? 'Europe/Berlin'
        : kind === 'iana'
          ? 'America/New_York'
          : 'Custom Eastern';
    const at = (value: string) =>
      kind === 'date'
        ? `;VALUE=DATE:${value}`
        : kind === 'utc'
          ? `:${value}${time}Z`
          : kind === 'floating'
            ? `:${value}${time}`
            : `;TZID=${zone}:${value}${time}`;

    const end = int(0, 4);
    if (end === 0) parts.push(`COUNT=${int(1, 25)}`);
    if (end === 1) {
      const u = new Date(day.getTime() + int(10, 900) * 86_400_000);
      const uymd = `${u.getUTCFullYear()}${pad(u.getUTCMonth() + 1)}${pad(u.getUTCDate())}`;
      parts.push(
        `UNTIL=${kind === 'date' ? uymd : `${uymd}T${pick(['000000', '120000', '235959'])}${kind === 'floating' ? '' : 'Z'}`}`,
      );
    }

    const lines = [`DTSTART${at(ymd)}`, `RRULE:${parts.join(';')}`];
    if (r() < 0.5)
      lines.push(
        kind === 'date' ? `DTEND;VALUE=DATE:${ymd}` : `DURATION:PT${int(0, 3)}H${int(0, 59)}M`,
      );
    if (r() < 0.25) {
      const x = new Date(day.getTime() + int(0, 60) * 86_400_000);
      lines.push(
        `EXDATE${at(`${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}`)}`,
      );
    }
    if (r() < 0.2) {
      const x = new Date(day.getTime() + int(-30, 400) * 86_400_000);
      lines.push(
        `RDATE${at(`${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}`)}`,
      );
    }
    out.push({
      name: `random ${i}: ${kind} ${parts.join(';')}`,
      ics: ics(
        ...(kind === 'vtimezone' ? BERLIN : kind === 'custom' ? CUSTOM : []),
        ...event(`UID:rand-${i}`, ...lines, `SUMMARY:Random ${i}`),
      ),
      max: 25,
    });
  }
  return out;
}

function withZone<T>(zone: string, run: () => T): T {
  const was = env.TZ;
  env.TZ = zone;
  try {
    return run();
  } finally {
    if (was === undefined) delete env.TZ;
    else env.TZ = was;
  }
}

function read(f: {
  ics: string;
  max?: number;
  window?: { from: number; to: number };
}): { ok: ParsedCalendar } | { error: string } {
  try {
    const parsed: ParsedCalendar = parseCalendar(f.ics, f.window ?? WINDOW, {
      maxOccurrences: f.max ?? 5000,
    });
    return { ok: parsed };
  } catch (e) {
    return { error: `${(e as Error).name}: ${(e as Error).message}` };
  }
}

/** Repeats only compare where they fall: key, start and end */
const brief = (out: ReturnType<typeof read>) =>
  'ok' in out ? { ok: out.ok.occurrences.map((o) => [o.key, o.start, o.end]) } : out;

const ZONED: [number, number, number, number, number, number, string][] = [
  [2026, 7, 1, 12, 0, 0, 'Europe/Berlin'],
  [2026, 1, 1, 12, 0, 0, 'America/New_York'],
  [2026, 7, 1, 12, 0, 0, 'Asia/Kolkata'],
  [2026, 3, 29, 2, 30, 0, 'Europe/Berlin'],
  [2026, 10, 25, 2, 30, 0, 'Europe/Berlin'],
  [2026, 3, 8, 2, 30, 0, 'America/New_York'],
  [2026, 11, 1, 1, 30, 0, 'America/New_York'],
  [2026, 12, 31, 23, 59, 59, 'Pacific/Kiritimati'],
  [2026, 2, 30, 25, 61, 0, 'Europe/Berlin'],
  [2026, 1, 1, 0, 0, 0, 'Nowhere/Land'],
  [2026, 1, 1, 0, 0, 0, 'UTC'],
];

const ICS_EVENTS = [
  {
    uid: 'task-1@ensydo',
    title:
      'Pay rent, \\ and; "more"\nsecond line with a long text that will need folding past 75 bytes ✓✓✓',
    allDay: false,
    start: Date.UTC(2026, 5, 1, 9, 30),
    end: Date.UTC(2026, 5, 1, 9),
    location: '  Room 1  ',
    description: 'Notes',
    url: 'https://example.com/x',
  },
  {
    uid: 'task-2',
    title: 'All day',
    allDay: true,
    start: '2026-06-02',
    end: '2026-06-02',
    url: 'mailto:x@y',
  },
  {
    uid: 'task-3',
    title: '',
    allDay: true,
    start: '2026-12-31',
    end: '2027-01-03',
    location: ' ',
    description: null,
  },
];

describe('rust calendar fixtures', () => {
  it('match calendar.ts', { timeout: 120_000 }, async () => {
    const random = randomFiles(160);
    const files = FILES.map((f) => ({
      ...f,
      out: Object.fromEntries(ZONES.map((z) => [z, withZone(z, () => read(f))])),
    }));
    const repeats = random.map((f) => ({
      ...f,
      out: Object.fromEntries(ZONES.map((z) => [z, withZone(z, () => brief(read(f)))])),
    }));
    // Setting TZ moves Date's zone in this process: check it did, or the fixture says nothing.
    expect(files[3]!.out['Europe/Berlin']).not.toEqual(files[3]!.out['America/New_York']);
    const zoned = ZONED.map((args) => ({ args, out: zonedTimeToEpoch(...args) }));
    const now = Date.UTC(2026, 11, 14, 8, 15, 30, 250);
    const toIcsCase = { events: ICS_EVENTS, now, out: toIcs(ICS_EVENTS, now) };
    const hashes = await Promise.all(
      [FILES[0]!.ics, 'DTSTAMP:1\r\nx\r\ndtstamp;tzid=a:2\nX-DTSTAMP:3\r\n', ''].map(
        async (body) => ({
          body,
          out: await calendarContentHash(body),
        }),
      ),
    );
    const want = JSON.parse(new TextDecoder().decode(readFileSync(file))) as {
      repeats: { name: string }[];
    };
    const fair = (r: { name: string }[]) => r.filter((f) => !icalJsBug(f.name));
    expect(repeats.length).toBe(want.repeats.length);
    expect({ ...want, repeats: fair(want.repeats) }).toEqual({
      window: WINDOW,
      files,
      repeats: fair(repeats),
      zoned,
      toIcs: toIcsCase,
      hashes,
    });
  });
});
