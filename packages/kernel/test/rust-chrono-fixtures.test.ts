import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import * as chrono from 'chrono-node';
import { describe, expect, it } from 'vitest';
import { utf8 } from '@ensydo/kernel';

/**
 * The Rust kernel's chrono fixtures (crates/ensydo-kernel, `quickadd::chrono`): what chrono-node
 * (the en casual, en GB and de casual readers, with `forwardDate` as quickadd.ts reads) finds in
 * a list of phrases and in seeded random ones, at two instants in two zones. The Rust port must
 * find the same (index in UTF-16, text, known values and date of the start and end).
 * After upgrading chrono-node: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-chrono`, then
 * `pnpm format`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/chrono.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

/** Where and when: a day before the EU leaves summer time, and the day the US enters it. */
const SETTINGS = [
  { zone: 'Europe/Berlin', now: '2026-10-24T08:00:00.000Z' },
  { zone: 'America/New_York', now: '2027-03-14T06:30:00.000Z' },
];

const PHRASES = [
  'dentist friday 3pm',
  'tomorrow at 5pm',
  'next friday 3pm',
  'in 2 weeks',
  'in 3 days 2 hours',
  'friday at noon',
  'tonight 8',
  'this weekend',
  'next weekday',
  'yesterday',
  'last day of month',
  'end of next month',
  '+3 days',
  'tomorrow +2 days',
  '2 days after tomorrow',
  '1 week before 5 dec 2027',
  'jan 5 - jan 9',
  '5/6',
  '12/25/2027',
  '10/11',
  'May',
  'in May',
  'the 3rd',
  'Sept 5th 2027',
  '2027-03-04T10:00',
  '2027-03-14 02:30',
  '1730',
  'at 1730',
  'meet 9-10',
  '10:30 CET',
  '3pm PT',
  '9am EST',
  'noon UTC+2',
  'midnight',
  'a few days from now',
  'half an hour later',
  'within 3 days',
  'until friday',
  'mid',
  'morgen um 9',
  'übermorgen 14 Uhr',
  'am 3. März',
  'nächsten Montag',
  'heute Abend',
  'morgen früh',
  'vor 2 Tagen',
  'in 3 Wochen',
  'Mo 10:00 bis 12:00',
  '3. bis 5. Mai',
  '10.11.',
  '10.11.2027',
  '25. Oktober 2:30',
  'Mi 14 Uhr',
  'Sa. 8:15',
  'innerhalb von 2 Tagen',
  '😀 tomorrow',
  // Case folds as JS's does without `u`: ſ isn't s, the Kelvin sign isn't k
  'x tueſday',
  'next ſunday',
  'in 2 wee\u212A',
  'ſeptember 5',
  'NEXT FRIDAY',
  'ÜBERMORGEN',
  'Café am Montag',
  'x',
  '',
];

/** Words the random phrases are made of (dates, times, and the words around them). */
const WORDS = [
  'tomorrow',
  'next',
  'friday',
  'at',
  '5pm',
  '3',
  'in',
  '2',
  'weeks',
  'days',
  'morgen',
  'um',
  '9',
  'Uhr',
  'am',
  'März',
  '3.',
  'bis',
  '-',
  '12:30',
  'noon',
  'tonight',
  'last',
  'month',
  'end',
  'of',
  'the',
  'May',
  'Mo',
  'Montag',
  'nächsten',
  'vor',
  'Tagen',
  '2027',
  '10/11',
  '5th',
  'Jan',
  'CET',
  'PT',
  '+',
  '1',
  'hour',
  'ago',
  'later',
  'this',
  'week',
  'abend',
  'heute',
  'übermorgen',
  '11.12.',
  '😀',
  'é',
  ',',
  '—',
  'T',
  '10.11.2027',
  '1730',
  'a',
  'few',
  'half',
  'an',
  'couple',
  'several',
  'sept',
  'weekend',
  'weekday',
  'midnight',
  'morning',
  'afternoon',
  'evening',
  'within',
  'until',
  'through',
  'till',
  'to',
  'Oktober',
  'Sonntag',
  'sunday',
  '2:30',
  '25.',
  'October',
];

/** mulberry32: the same phrases on every run. */
function prng(seed: number) {
  let a = seed;
  return (n: number) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

function phrases(): string[] {
  const int = prng(7);
  const random = Array.from({ length: 400 }, () =>
    Array.from({ length: 1 + int(6) }, () => WORDS[int(WORDS.length)]!).join(int(5) ? ' ' : ''),
  );
  return [...PHRASES, ...random];
}

/** What `reader` finds in `text` at `at`, as quickadd.ts asks (`forwardDate`). */
function read(reader: chrono.Chrono, text: string, at: Date) {
  return reader.parse(text, at, { forwardDate: true }).map((r) => ({
    index: r.index,
    text: r.text,
    start: components(r.start),
    end: r.end ? components(r.end) : null,
  }));
}

function components(c: chrono.ParsedComponents) {
  const known: Record<string, number> = {};
  for (const k of [
    'year',
    'month',
    'day',
    'weekday',
    'hour',
    'minute',
    'second',
    'millisecond',
    'meridiem',
    'timezoneOffset',
  ] as const) {
    if (c.isCertain(k)) known[k] = c.get(k)!;
  }
  return { date: c.date().getTime(), known };
}

/** What each reader finds in each phrase, read in the process's zone set to `zone`. */
function findings(zone: string, now: string) {
  const was = env.TZ;
  env.TZ = zone;
  try {
    const at = new Date(now);
    return phrases().map((text) => ({
      text,
      en: read(chrono.en.casual, text, at),
      gb: read(chrono.en.GB, text, at),
      de: read(chrono.de.casual, text, at),
    }));
  } finally {
    if (was === undefined) delete env.TZ;
    else env.TZ = was;
  }
}

describe('Rust chrono fixtures', () => {
  it('holds what chrono-node finds', () => {
    const cases = SETTINGS.map(({ zone, now }) => ({ zone, now, phrases: findings(zone, now) }));
    // Setting TZ moves Date's zone in this process: check it did, or the fixture says nothing.
    expect(cases[0]!.phrases[0]!.en[0]!.start.date).not.toBe(
      cases[1]!.phrases[0]!.en[0]!.start.date,
    );
    if (update) writeFileSync(file, utf8(`${JSON.stringify({ cases })}\n`));
    expect(JSON.parse(new TextDecoder().decode(readFileSync(file)))).toEqual({ cases });
  });
});
