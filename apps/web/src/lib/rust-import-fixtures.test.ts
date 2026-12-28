import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cwd, env } from 'node:process';
import { fuzz } from '@ensydo/test-support/fuzz';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseGoogleTasks } from './google-tasks';
import type { ImportTask } from './import';
import { parsePasted } from './pasted';
import { parseTickTick } from './ticktick';
import { NoTasksError, NotICalendarError, parseVtodo } from './vtodo';

/**
 * Vectors for the phone's importers (`crates/ensydo-core/src/features/import/`, checked by
 * `crates/ensydo-core/tests/import_parsers.rs`): generated files of each format (TickTick CSV,
 * Google Tasks JSON, iCalendar, pasted text) with what the web's parsers read in them. The cases
 * come from a fixed seed, at a fixed time in a fixed zone. It also checks that what a generated
 * file holds doesn't vanish: every task with a title or notes that isn't left out on purpose.
 *
 * After changing a parser or a generator: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-import` in
 * `apps/web`, then `pnpm format` (this test compares the file's values).
 *
 * A larger local run, written elsewhere and compared by the Rust test from there:
 * `IMPORT_CASES=5000 IMPORT_FIXTURE=/tmp/big.json pnpm vitest run rust-import`, then
 * `IMPORT_FIXTURE=/tmp/big.json cargo test -p ensydo-core --features screens --test import_parsers`.
 * `FUZZ_SEED` picks other cases.
 */
const committed = `${cwd()}/../../crates/ensydo-core/fixtures/importers.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;
const large = Number(env.IMPORT_CASES) || 0;
const COUNT = large || 60;
const SEED = fuzz().seed ?? 20261127;

const ZONE = 'Europe/Berlin';
const NOW = Date.parse('2026-10-23T12:00:00.000Z');

const zoneBefore = env.TZ;
env.TZ = ZONE;
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
  env.TZ = zoneBefore;
});

// ---------------------------------------------------------------------------------------------
// Generators

const pick = <T>(...v: T[]) => fc.constantFrom(...v);
/** Mostly the first, sometimes the second */
const mostly = <T>(usual: fc.Arbitrary<T>, rare: fc.Arbitrary<T>, weight = 5) =>
  fc.oneof({ weight, arbitrary: usual }, { weight: 1, arbitrary: rare });
const list = <T>(a: fc.Arbitrary<T>, max: number, min = 0) =>
  fc.array(a, { minLength: min, maxLength: max, size: 'max' });

/** White space JS and Rust may not agree on */
const SPACES = ['\u00a0', '\u2003', '\u3000', '\ufeff', '\u0085', '\u2028', '\u180e', '\u200b'];
const PIECES = [
  'milk',
  'Call mom',
  'Größe',
  '😀',
  '👩‍👩‍👧',
  'e\u0301',
  'İ',
  'ſ',
  'a,b',
  'x;y',
  '"quoted"',
  "it's",
  '\\',
  '\\n',
  '\t',
  ' ',
  ' ',
  '  ',
  ',',
  ';',
  ':',
  '"',
  '#tag',
  '[x]',
  '- ',
  'https://a.b/c?d=e&f',
  '<b>',
  '=1+1',
];
const piece = mostly(pick(...PIECES), pick(...SPACES), 9);
/** Text on one line */
const oneLine = list(piece, 5).map((p) => p.join(''));
/** Text with line breaks of every kind */
const text = list(mostly(piece, pick('\n', '\n', '\r\n', '\r'), 3), 7).map((p) => p.join(''));
/** A title: often words, sometimes empty, blank, repeated or long */
const title = fc.oneof(
  { weight: 4, arbitrary: pick('Milk', 'Call mom', 'Pay rent 😀', 'Milk') },
  { weight: 4, arbitrary: oneLine },
  { weight: 1, arbitrary: pick('', '   ', ...SPACES) },
  // Around the 200 units a title taken from notes is cut at
  { weight: 1, arbitrary: fc.integer({ min: 197, max: 203 }).map((n) => `${'a'.repeat(n)}😀 end`) },
);
const bom = mostly(fc.constant(''), pick('\ufeff'));
const eol = pick('\r\n', '\r\n', '\n', '\r');

// --- TickTick

const TICKTICK_DATES = [
  '',
  '2026-10-20T07:30:00+0000',
  '2026-10-24T22:00:00+0000',
  '2026-03-29T01:30:00+0000',
  '2026-10-25T00:30:00+0000',
  '2026-10-25T01:30:00Z',
  '2026-10-20 07:30:00',
  '2026-10-20T07:30:00+05:30',
  '2026-10-20T07:30:00-0800',
  '2026-10-20T07:30+0000',
  '2026-10-20T07:30:00.1234567+0000',
  ' 2026-10-20T07:30:00+0000 ',
  '2026-10-20t07:30:00z',
  '2026-10-20',
  '2026-02-30T10:00:00+0000',
  '2026-13-01T10:00:00+0000',
  '2026-10-20T24:00:00+0000',
  '2026-10-20T07:30:60+0000',
  '2026-10-20T07:30:00+00',
  '0000-01-01T00:00:00+0000',
  '9999-12-31T23:59:59+0000',
  '20261020T073000Z',
  '2026/10/20 07:30',
  'March 1, 2026',
  '1700000000000',
  'soon',
];
const ZONES = [
  '',
  'Europe/Berlin',
  'America/New_York',
  'UTC',
  'Asia/Kolkata',
  'Australia/Lord_Howe',
  'US/Pacific',
  'Etc/GMT+5',
  'Europe/Kyiv',
  'europe/berlin',
  'Mars/Olympus',
  '+05:00',
  'GMT+1',
  'EST',
];
const date = mostly(pick(...TICKTICK_DATES.slice(0, 7)), pick(...TICKTICK_DATES), 1);
const YESNO = [
  '',
  '0',
  '1',
  'Y',
  'y',
  'yes',
  'N',
  'n',
  'no',
  'false',
  'true',
  'TRUE',
  'null',
  '-1',
];
const RRULES = [
  '',
  'RRULE:FREQ=DAILY;INTERVAL=3',
  'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH',
  'FREQ=WEEKLY;BYDAY=SU,SA',
  'rrule:freq=weekly;byday=mo',
  'RRULE:FREQ=weekly;BYDAY=2MO, -1fr,XX',
  'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1',
  'RRULE:FREQ=MONTHLY;BYMONTHDAY= -1 ',
  'RRULE:FREQ=YEARLY;COUNT=3',
  'RRULE:FREQ=HOURLY',
  'RRULE:FREQ=DAILY;INTERVAL=1.5',
  'RRULE:FREQ=DAILY;INTERVAL=0x10',
  'RRULE:FREQ=DAILY;INTERVAL=1e9',
  'RRULE:FREQ=DAILY;INTERVAL=-3',
  'RRULE:FREQ=DAILY;INTERVAL=Infinity',
  'RRULE:FREQ=DAILY;INTERVAL=abc',
  'RRULE:FREQ=DAILY;FREQ=WEEKLY',
  'ERULE:NAME=CUSTOM',
  'LUNAR',
  ';;=;',
];
const TRIGGERS = [
  '',
  'TRIGGER:-PT30M',
  'TRIGGER:PT0S',
  'TRIGGER:P0DT9H0M0S',
  'TRIGGER:-P1DT15H0M0S',
  'TRIGGER:-PT30M,TRIGGER:PT0S,TRIGGER:-PT30M',
  'P1W,-P1W',
  '-P99999999D',
  'TRIGGER:PT90S',
  'TRIGGER:-P0D',
  'P,-P,PT',
  'TRIGGER:-PT1H\nTRIGGER:-PT2H',
  Array.from({ length: 12 }, (_, i) => `-PT${i + 1}M`).join(','),
];
const ORDERS = [
  '',
  '0',
  '1',
  '2',
  '-100',
  '200',
  '1.5',
  '.5',
  '5.',
  '-0',
  '1e400',
  '-1e400',
  'Infinity',
  'NaN',
  'inf',
  '0x10',
  '0b1',
  '1_000',
  '  7 ',
  '9007199254740993',
  '-9223372036854775808',
  'abc',
];
const PINS = [
  '',
  '0',
  '-1',
  'N',
  'Y',
  'false',
  'NULL',
  'yes',
  '2026-10-03T10:00:00+0000',
  '1696327200000',
  '999999999999',
  '8640000000000001',
  '999999999999999999999',
  'later',
];
const CONTENT_LINES = [
  '',
  'Bring:',
  'plain text',
  '▫cake',
  '▪plates',
  '▫',
  '  ▪ spaced  ',
  '- [ ] open',
  '- [x] done',
  '* [X] Done',
  '-[x] no space',
  '- [] none',
  '▫a\u2028b',
  '\u0085▫odd',
  '\u00a0▫nbsp',
  '"q", x',
  '😀',
  ...SPACES,
];
const content = mostly(
  list(
    mostly(pick(...CONTENT_LINES), oneLine, 3).chain((l) => eol.map((e) => l + e)),
    4,
  ).map((l) => l.join('').replace(/(\r\n|\r|\n)$/, '')),
  text,
);

/** A column of a backup, and what its cells hold */
const COLUMNS: [string, fc.Arbitrary<string>][] = [
  ['Folder Name', pick('', '', 'Home', '🏠 Home', ' Home ', 'Travel')],
  [
    'List Name',
    mostly(pick('Groceries', '🛒 Groceries', 'Work', 'work'), pick('', ' ', ...SPACES)),
  ],
  ['Title', title],
  ['Kind', pick('TEXT', 'TEXT', '', 'NOTE', 'note', 'CHECKLIST', 'Checklist')],
  ['Tags', pick('', 'a', 'a, b', '#a,#b', ',,', '##x', 'a,a', ' shop ,weekly', '#', '\u0085,z')],
  ['Content', content],
  ['Is Check list', pick('N', 'N', 'Y', 'y', '')],
  ['Start Date', date],
  ['Due Date', date],
  ['Reminder', pick(...TRIGGERS)],
  ['Repeat', pick(...RRULES)],
  ['Priority', pick('0', '1', '3', '5', 'p1', 'P3', '2', '', ' 5 ', 'high')],
  ['Status', pick('0', '0', '1', '2', '-1', '', ' 1 ', '3')],
  ['Completed Time', date],
  ['Order', pick(...ORDERS)],
  ['Timezone', mostly(pick('Europe/Berlin', 'UTC', ''), pick(...ZONES), 1)],
  ['Is All Day', pick(...YESNO)],
  ['Column Name', pick('', '', 'To buy', 'Done', 'to buy', '😀 col')],
  ['taskId', pick('t1', 't2', 't3', 't4', '', '')],
  ['parentId', pick('', '', '', 't1', 't2', 't9')],
];
const PIN_HEADERS = ['Pinned', 'Is Pinned', 'Pinned Time', 'pin', 'Spin'];
const ARCHIVE_HEADERS = ['Archived', 'List Archived', 'Is Archived', ' status '];

/** A cell as RFC 4180 writes it, quoted when it must be or just because */
const quoted = (s: string, always: boolean) =>
  always || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;

interface Built {
  input: string;
  /** What must be in the output: titles and pieces of notes */
  holds: { title: string; notes: string[] }[];
}

const ticktick: fc.Arbitrary<Built> = fc
  .record({
    bom,
    eol,
    preamble: mostly(fc.constant(true), fc.constant(false)),
    drop: mostly(fc.constant([] as number[]), list(fc.nat(COLUMNS.length - 1), 3), 4),
    reverse: mostly(fc.constant(false), fc.constant(true)),
    pin: mostly(fc.constant(''), pick(...PIN_HEADERS), 2),
    archive: mostly(fc.constant(''), pick(...ARCHIVE_HEADERS), 2),
    rows: list(
      fc.record({
        cells: fc.tuple(...COLUMNS.map(([, a]) => a)),
        pin: pick(...PINS),
        archive: pick(...PINS),
        always: fc.boolean(),
        short: mostly(fc.constant(0), fc.integer({ min: 1, max: 8 }), 9),
      }),
      3,
      1,
    ),
    broken: mostly(fc.constant(''), pick('"open', 'a,"b"c,d', ',,,', '""', '\u0085'), 6),
    trailing: fc.boolean(),
  })
  .map((f) => {
    const names = COLUMNS.map(([n]) => n);
    let cols = names.map((_, i) => i).filter((i) => !f.drop.includes(i));
    if (f.reverse) cols = cols.toReversed();
    const header = [...cols.map((i) => names[i]!), f.pin, f.archive].filter(Boolean);
    const rows = f.rows.map((r) => {
      const cells = [
        ...cols.map((i) => r.cells[i]!),
        ...(f.pin ? [r.pin] : []),
        ...(f.archive ? [r.archive] : []),
      ];
      return (r.short ? cells.slice(0, -r.short) : cells).map((c) => quoted(c, r.always)).join(',');
    });
    const lines = [
      ...(f.preamble ? ['"Date: 2026-10-14+0000"', '"Status: \n0 Normal\n2 Archived"'] : []),
      header.map((h) => quoted(h, true)).join(','),
      ...rows,
      ...(f.broken ? [f.broken] : []),
    ];
    const input = f.bom + lines.join(f.eol) + (f.trailing ? f.eol : '');
    const holds: Built['holds'] = [];
    for (const r of f.rows) {
      const get = (name: string) => {
        const at = header.indexOf(name);
        const i = names.indexOf(name);
        const short = r.short ? header.length - r.short : header.length;
        return at >= 0 && at < short ? r.cells[i]! : '';
      };
      const t = get('Title').trim();
      const c = get('Content');
      if (!get('List Name').trim() || (!t && !c.trim())) continue;
      // Checklist marks move into the checklist; the words of every line stay.
      const notes = c
        .split(/\r\n|\r|\n/)
        .map((l) => l.replace(/^\s*(?:[▫▪]|[-*]\s+\[[ xX]\])/, '').trim())
        .filter(Boolean);
      // Without a title, the first line of the notes names it.
      holds.push({ title: t, notes });
    }
    return { input, holds };
  });

// --- Google Tasks

const GOOGLE_DATES = [
  '2026-11-14T00:00:00.000Z',
  '2026-10-29T10:00:00.000Z',
  '2026-10-25T02:30:00',
  '2026-03-29T02:30:00',
  '2026-10-29T10:00:00+05:30',
  '2026-10-29T10:00:00+0530',
  '2026-10-29 10:00:00Z',
  '2026-10-29t10:00:00z',
  '2026-10-29',
  '2026-10-29T10:00Z',
  '2026-10-29T10:00:00.123456789Z',
  '2026-10-29T24:00:00Z',
  '2026-10-29T10:00:60Z',
  '2026-02-30',
  '2026-02-30T00:00:00.000Z',
  '2026-13-01',
  '2026-10-29Tsoon',
  '2026-10-29 soon',
  '2026-10-29x',
  '29.10.2026',
  '',
];
const gdate = mostly(pick(...GOOGLE_DATES.slice(0, 3)), pick(...GOOGLE_DATES), 1);
/** Any JSON value, for a field of the wrong type */
const wrong = pick<unknown>(null, 1, true, '', [], {}, ['x'], { a: 1 }, 1.5, 2 ** 53);
const field = <T>(a: fc.Arbitrary<T>) => mostly<unknown>(a, wrong, 12);
const link = fc.record(
  {
    type: field(pick('email')),
    description: field(mostly(pick('Your trip [Lisbon]', 'a\\b', ''), oneLine, 2)),
    link: field(
      pick(
        'https://mail.google.com/mail/#all/18f0c',
        'HTTP://x.y/a(1) b',
        ' https://x.y/\u0085z ',
        'https://x.y/\u00a0\ufeff',
        'ftp://x',
        'javascript:alert(1)',
        'http:/x',
        '',
        'https://ö.de/😀',
      ),
    ),
  },
  { requiredKeys: ['link'] },
);
const gtask = fc.record(
  {
    id: field(pick('a', 'b', 'c', 'd', '', 'a')),
    title: field(title),
    notes: field(
      mostly(
        text,
        fc
          .tuple(fc.integer({ min: 198, max: 202 }), pick('', '\nsecond'))
          .map(([n, rest]) => `${'n'.repeat(n)}😀 tail${rest}`),
        6,
      ),
    ),
    parent: field(pick('a', 'b', 'c', 'zz', '')),
    position: field(
      pick(
        '00000000000000000000',
        '00000000000000000001',
        '1',
        '10',
        '9',
        '',
        '-1',
        '😀',
        '\uffff',
      ),
    ),
    status: field(pick('needsAction', 'completed', 'completed', 'Completed')),
    due: field(gdate),
    completed: field(gdate),
    updated: field(gdate),
    deleted: field(mostly(fc.constant(false), fc.constant(true), 6)),
    hidden: field(mostly(fc.constant(false), fc.constant(true), 6)),
    links: field(list(mostly<unknown>(link, wrong, 6), 2)),
    extra: wrong,
  },
  { requiredKeys: ['title'] },
);
const glist = fc.record(
  {
    title: field(mostly(pick('My Tasks', 'Work', '', '  '), title, 3)),
    items: field(list(mostly<unknown>(gtask, wrong, 9), 3)),
  },
  { requiredKeys: ['items'] },
);
/** JSON text a hand or another tool could have written, which `JSON.stringify` wouldn't */
const ODD_JSON = [
  '1e400',
  '-0',
  '"\\ud800"',
  '"\\ud83d\\ude00"',
  `${'['.repeat(130)}${']'.repeat(130)}`,
  'NaN',
  '01',
];
const google: fc.Arbitrary<Built> = fc
  .record({
    bom,
    kind: mostly(fc.constant('tasks#taskLists'), pick('tasks#taskList', ''), 20),
    lists: list(mostly<unknown>(glist, wrong, 9), 2, 1),
    indent: pick(0, 0, 1),
    odd: mostly(fc.constant(''), pick(...ODD_JSON), 12),
    broken: mostly(fc.constant(false), fc.constant(true), 20),
  })
  .map((f) => {
    let input = JSON.stringify({ kind: f.kind, items: f.lists }, null, f.indent);
    if (f.odd) input = input.replace(/\}$/, `${f.indent ? '\n' : ''},"etag":${f.odd}}`);
    if (f.broken) input = input.slice(0, -2);
    const holds: Built['holds'] = [];
    const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    for (const l of f.lists.filter(obj))
      for (const t of (Array.isArray(l.items) ? l.items : []).filter(obj)) {
        if (t.deleted === true || t.hidden === true) continue;
        const [name, notes] = [str(t.title), str(t.notes)];
        if (!name && !notes) continue;
        holds.push({
          title: name,
          notes: notes
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean),
        });
      }
    return { input: f.bom + input, holds };
  });

// --- iCalendar

/** A TEXT value escaped (RFC 5545 3.3.11) */
const escaped = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
/** A line folded after `at` characters, never inside one */
const folded = (line: string, at: number, e: string, lead: string) => {
  const chars = Array.from(line);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += at) out.push(chars.slice(i, i + at).join(''));
  return out.join(e + lead);
};
const ICS_DATES = [
  ';VALUE=DATE:20261020',
  ':20261020T073000Z',
  ';TZID=Europe/Berlin:20261020T093000',
  ':20261020T093000',
  ';TZID=America/New_York:20261101T013000',
  ';TZID=Europe/Berlin:20260329T023000',
  ';TZID=Europe/Berlin:20261025T023000',
  ':20260329T023000',
  ';TZID="Asia/Kolkata":20261020T093000',
  ';TZID=Mars/Olympus:20261020T093000',
  ';TZID=W. Europe Standard Time:20261020T093000',
  ';TZID=europe/berlin:20261020T093000',
  ';TZID=Custom:20261020T093000',
  ';TZID=Europe/Berlin:20261020T073000Z',
  ';VALUE=DATE:20260230',
  ';VALUE=DATE:20261301',
  ':20260230T250000Z',
  ':20261020',
  ';VALUE=DATE:20261020T093000',
  ';VALUE=DATE-TIME:20261020T093000',
  ':2026-10-20T09:30:00Z',
  ':20261020T0930',
  ':00010101T000000Z',
  ':99991231T235959Z',
  ':soon',
  ':',
];
const idate = mostly(pick(...ICS_DATES.slice(0, 13)), pick(...ICS_DATES), 8);
const ICS_RRULES = [
  'FREQ=DAILY',
  'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU',
  'FREQ=WEEKLY;BYDAY=2TU',
  'FREQ=MONTHLY;BYDAY=2TU',
  'FREQ=MONTHLY;BYMONTHDAY=-1',
  'FREQ=MONTHLY;BYMONTHDAY=20',
  'FREQ=MONTHLY;BYMONTHDAY=20,21',
  'FREQ=YEARLY;BYMONTH=3',
  'FREQ=DAILY;COUNT=5',
  'FREQ=DAILY;COUNT=0',
  'FREQ=DAILY;COUNT=100000',
  'FREQ=DAILY;UNTIL=20261231',
  'FREQ=DAILY;UNTIL=20261231T235959Z',
  'FREQ=DAILY;INTERVAL=0',
  'FREQ=DAILY;INTERVAL=1000',
  'FREQ=HOURLY',
  'freq=daily;interval=3',
  'FREQ=DAILY;X-FOO=1',
  'FREQ=DAILY;BYSETPOS=1',
  'FREQ=NEVER',
  'INTERVAL=2',
  'FREQ=DAILY;UNTIL=soon',
];
const ICS_TRIGGERS = [
  ':-PT30M',
  ':PT0S',
  ':-P1D',
  ':P1DT9H',
  ':-P1W',
  ':PT90S',
  ':-PT90S',
  ':-PT30S',
  ';RELATED=END:-PT1H',
  ';related=end:-P1D',
  ';RELATED=START:-PT10M',
  ';VALUE=DATE-TIME:20261019T080000Z',
  ';VALUE=DATE-TIME:20261019T080000',
  ';TZID=America/New_York;VALUE=DATE-TIME:20261019T080000',
  ':-P1000D',
  ':+P1D',
  ':P2D',
  ':soon',
  ':',
];
const ICS_EXTRA = [
  'PRIORITY:0',
  'PRIORITY:1',
  'PRIORITY:5',
  'PRIORITY:9',
  'PRIORITY:10',
  'PRIORITY: 3',
  'PRIORITY:high',
  'PRIORITY:3.7',
  'CATEGORIES:a,b',
  'CATEGORIES:#a,a\\,b, c ,',
  'CATEGORIES:😀,\u0085,\u00a0',
  `CATEGORIES:${Array.from({ length: 24 }, (_, i) => `c${i}`).join(',')}`,
  'STATUS:COMPLETED',
  'STATUS:completed',
  'STATUS:CANCELLED',
  'STATUS:NEEDS-ACTION',
  'COMPLETED:20261021T100000Z',
  'COMPLETED:20261021T100000',
  'COMPLETED;VALUE=DATE:20261021',
  'PERCENT-COMPLETE:100',
  'PERCENT-COMPLETE:50',
  'PERCENT-COMPLETE:1e2',
  'RELATED-TO:u1',
  'RELATED-TO;RELTYPE=PARENT:u2',
  'RELATED-TO;RELTYPE=CHILD:u1',
  'RELATED-TO;reltype=parent: u3 ',
  'RELATED-TO:zz',
  'X-APPLE-SORT-ORDER:1',
  'X-APPLE-SORT-ORDER:-5',
  'X-APPLE-SORT-ORDER:1.5',
  'X-APPLE-SORT-ORDER:1e400',
  'X-APPLE-SORT-ORDER:abc',
  'X-APPLE-SORT-ORDER:',
  'X-APPLE-SORT-ORDER:0x10',
  'X-APPLE-SORT-ORDER:700000000000000000000',
  'LOCATION:Office\\, 2nd floor',
  'URL:https://a.b/c?d=e,f;g',
  'URL;VALUE=URI:https://a.b/\\n',
  'RECURRENCE-ID:20261020T093000Z',
  'X-UNKNOWN;P="a:b;c":v',
  'item1.X-GROUP:1',
  'DTSTAMP:20261001T000000Z',
];
const BROKEN_LINES = [
  'no colon here',
  ':no name',
  ' folded from nothing',
  'END:VTODO',
  'BEGIN:VTODO',
  'SUMMARY;X="unclosed:1',
  'DTSTART;=:1',
  '',
  '\u0085',
];
const itodo = fc.record({
  uid: mostly(pick('u1', 'u2', 'u3', 'u1'), pick('', ' u1 ', "u1'"), 6),
  summary: fc.option(title, { nil: null, freq: 8 }),
  description: fc.option(
    mostly(
      text,
      fc.integer({ min: 198, max: 202 }).map((n) => `${'d'.repeat(n)}😀 tail`),
      8,
    ),
    { nil: null, freq: 2 },
  ),
  /** Values written without escaping */
  raw: mostly(fc.constant(false), fc.constant(true), 8),
  params: pick('', '', '', ';LANGUAGE=en', ';ALTREP="cid:part1;x"'),
  lower: mostly(fc.constant(false), fc.constant(true), 8),
  dtstart: fc.option(idate, { freq: 1 }),
  due: fc.option(idate, { freq: 1 }),
  rrule: fc.option(mostly(pick(...ICS_RRULES.slice(0, 13)), pick(...ICS_RRULES), 6), {
    nil: null,
    freq: 2,
  }),
  alarms: mostly(
    fc.constant([] as string[]),
    list(mostly(pick(...ICS_TRIGGERS.slice(0, 14)), pick(...ICS_TRIGGERS), 9), 3, 1),
    1,
  ),
  extra: list(pick(...ICS_EXTRA), 3),
});
const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:Custom',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0300',
  'TZOFFSETTO:+0300',
  'END:STANDARD',
  'END:VTIMEZONE',
];
const ics: fc.Arbitrary<Built & { name: string }> = fc
  .record({
    bom,
    eol,
    lead: pick(' ', ' ', '\t'),
    at: mostly(fc.constant(74), fc.integer({ min: 5, max: 30 }), 2),
    calname: pick('', '', 'X-WR-CALNAME:Home\\, sweet', 'X-WR-CALNAME:  ', 'X-WR-CALNAME:😀 Work'),
    fileName: pick('', 'tasks.ics', 'My.List.ICAL', '.ics', ' x .ifb', 'a.icalendar', 'b.txt'),
    zone: mostly(fc.constant(false), fc.constant(true), 4),
    event: mostly(fc.constant(false), fc.constant(true), 4),
    todos: mostly(list(itodo, 3, 1), list(itodo, 0), 12),
    second: mostly(list(itodo, 0), list(itodo, 1, 1), 6),
    broken: mostly(
      fc.constant(null),
      fc.record({ line: pick(...BROKEN_LINES), at: fc.nat(30) }),
      24,
    ),
    cut: mostly(fc.constant(0), fc.integer({ min: 1, max: 30 }), 40),
  })
  .map((f) => {
    const holds: Built['holds'] = [];
    const todo = (t: (typeof f.todos)[number]) => {
      const value = (s: string) => (t.raw ? s : escaped(s));
      const name = (n: string) => (t.lower ? n.toLowerCase() : n);
      const out = [
        name('BEGIN:VTODO'),
        ...(t.uid ? [`${name('UID')}:${t.uid}`] : []),
        ...(t.summary === null ? [] : [`${name('SUMMARY')}${t.params}:${value(t.summary)}`]),
        ...(t.description === null ? [] : [`${name('DESCRIPTION')}:${value(t.description)}`]),
        ...(t.dtstart === null ? [] : [`${name('DTSTART')}${t.dtstart}`]),
        ...(t.due === null ? [] : [`${name('DUE')}${t.due}`]),
        ...(t.rrule === null ? [] : [`${name('RRULE')}:${t.rrule}`]),
        ...t.extra,
        ...t.alarms.flatMap((a) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER${a}`, 'END:VALARM']),
        name('END:VTODO'),
      ];
      const s = t.summary?.trim() ?? '';
      const d = t.description?.trim() ?? '';
      if (!t.raw && (s || d) && !t.extra.some((e) => e.startsWith('RECURRENCE-ID')))
        holds.push({
          title: s.replace(/\r\n|\r/g, '\n'),
          notes: d
            .split(/\r\n|\r|\n/)
            .map((l) => l.trim())
            .filter(Boolean),
        });
      return out;
    };
    const calendar = (todos: typeof f.todos, extra: string[]) => [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      ...extra,
      ...todos.flatMap(todo),
      'END:VCALENDAR',
    ];
    const lines = [
      ...calendar(f.todos, [
        ...(f.calname ? [f.calname] : []),
        ...(f.zone ? VTIMEZONE : []),
        ...(f.event ? ['BEGIN:VEVENT', 'SUMMARY:An event', 'END:VEVENT'] : []),
      ]),
      ...(f.second.length ? calendar(f.second, []) : []),
    ].map((l) => folded(l, f.at, f.eol, f.lead));
    if (f.broken) lines.splice(f.broken.at % (lines.length + 1), 0, f.broken.line);
    const kept = f.cut ? lines.slice(0, -f.cut) : lines;
    // A cut file, a stray BEGIN or END, or a line folded onto a BEGIN takes a task apart.
    const damaged = !!f.cut || /^(BEGIN:|END:| )/.test(f.broken?.line ?? '');
    return { input: f.bom + kept.join(f.eol), holds: damaged ? [] : holds, name: f.fileName };
  });

// --- Pasted text

const INDENT = [
  '',
  '',
  '',
  '  ',
  '    ',
  '\t',
  ' \t',
  '        ',
  '\u00a0\u00a0',
  '\u2003',
  '\u3000',
  '\u0085',
  '\ufeff',
];
const MARKS = [
  '',
  '',
  '- ',
  '* ',
  '+ ',
  '• ',
  '1. ',
  '2) ',
  '123. ',
  '1234. ',
  '- [ ] ',
  '- [x] ',
  '- [-] ',
  '[X] ',
  '[✓]',
  '☐ ',
  '☑',
  '✅ ',
  '> ',
  '>> - [ ] ',
  '> > ',
  '# ',
  '## ',
  '###### ',
  '####### ',
  '#\u00a0',
  '-\u00a0',
  '-\u0085',
  '- ',
  '– ',
];
const WORDS = [
  'milk',
  'Trip',
  'plain words',
  'Größe 😀',
  'Call mom tomorrow 3pm',
  'Taxes #home !high {fri}',
  'gym every monday',
  'pay 10/12',
  'movie tonight',
  'meet 24.12. um 18 Uhr',
  'morgen Müll !1 #haus',
  'report in 3 days',
  'x !!',
  '#errand',
  '!high',
  'tomorrow',
  'every 2nd tuesday',
  'call at 14:00 on march 29',
  'standup daily at 9',
  'done #',
  'trailing ##',
  'a  b',
  'e\u0301 İ ſ',
  '2024 taxes',
  '',
  '---',
  '***',
  '* * *',
  '___',
  '-',
  '[ ]',
  ...SPACES,
];
const pastedLine = fc
  .record({
    indent: pick(...INDENT),
    mark: pick(...MARKS),
    words: mostly(pick(...WORDS), oneLine, 3),
    end: pick('', '', '', '  ', ' #', '\u0085', '\u00a0', '\ufeff'),
  })
  .map((l) => l.indent + l.mark + l.words + l.end);
const pasted: fc.Arbitrary<Built & { language: string; dayFirst: boolean }> = fc
  .record({
    lines: list(fc.tuple(pastedLine, eol), 7, 1),
    reading: pick(['en', false], ['en', false], ['en', true], ['de', true]),
    bom,
  })
  .map((f) => {
    const input = f.bom + f.lines.map(([l, e]) => l + e).join('');
    // A line of plain words is a task with them, whatever is around it.
    const holds = f.lines.flatMap(([l]) => {
      const words = l.replace(/^[ \t]*(?:[-*+•] |\d\. |- \[[ x]\] )?/, '');
      return ['milk', 'plain words', 'Größe 😀', 'Trip', '2024 taxes'].includes(words)
        ? [{ title: words, notes: [] }]
        : [];
    });
    return {
      input,
      holds,
      language: f.reading[0] as string,
      dayFirst: f.reading[1] as boolean,
    };
  });

// ---------------------------------------------------------------------------------------------
// What the web reads

/** A task's fields that say something, as the Rust test writes its own */
function task(t: ImportTask, order: number) {
  const out: Record<string, unknown> = { key: t.key, title: t.title, order };
  const set = (name: string, value: unknown) => {
    if (value === null || value === undefined || value === false || value === '' || value === 0)
      return;
    if (Array.isArray(value) && !value.length && name !== 'checklist') return;
    out[name] = value;
  };
  set('parentKey', t.parentKey);
  set('body', t.body);
  set('kind', t.kind === 'task' ? null : t.kind);
  set('completedAt', t.completedAt);
  set('cancelled', t.cancelled);
  set('start', t.start);
  set('reminders', t.reminders);
  set('repeat', t.repeat);
  set('priority', t.priority);
  set('tags', t.tags);
  set('section', t.section);
  set('deadline', t.deadline);
  set('deadlineReminders', t.deadlineReminders);
  set('evening', t.evening);
  set('checklist', t.checklist);
  set('pinnedAt', t.pinnedAt);
  return out;
}

function shape(l: {
  name: string;
  folder: string | null;
  archived?: boolean;
  sections: string[];
  tasks: ImportTask[];
}) {
  // The place a task gets: the importer sorts by `order` (import.ts `fill`).
  const place = new Map([...l.tasks].sort((a, b) => a.order - b.order).map((t, i) => [t, i]));
  return {
    name: l.name,
    folder: l.folder,
    archived: !!l.archived,
    sections: l.sections,
    tasks: l.tasks.map((t) => task(t, place.get(t)!)),
  };
}

type Output = { lists: ReturnType<typeof shape>[]; title?: string | null } | { error: string };
interface Case extends Built {
  name?: string;
  language?: string;
  dayFirst?: boolean;
}

/** A lone surrogate (a cut emoji) isn't valid JSON to Rust, nor storable text: U+FFFD */
const wellFormed = <T>(v: T): T =>
  JSON.parse(JSON.stringify(v), (_, s: unknown) =>
    typeof s === 'string' ? s.toWellFormed() : s,
  ) as T;

/** `anyIsNotIt`: whatever the parser throws, the app says the file isn't one (FileImport.svelte) */
function read(run: () => Output, anyIsNotIt: boolean): Output {
  try {
    return wellFormed(run());
  } catch (e) {
    if (e instanceof NoTasksError) return { error: 'noTasks' };
    const known =
      anyIsNotIt ||
      e instanceof NotICalendarError ||
      (e instanceof Error && /^Not a (TickTick backup|Google Tasks export)$/.test(e.message));
    // A TickTick throw of another kind is a bug: the app refuses the whole file for it too.
    return { error: known ? 'notIt' : `crash: ${(e as Error).name}` };
  }
}

const FORMATS: [string, fc.Arbitrary<Case>, (c: Case) => Output][] = [
  ['ticktick', ticktick, (c) => ({ lists: parseTickTick(c.input).map(shape) })],
  ['google', google, (c) => ({ lists: parseGoogleTasks(c.input).map(shape) })],
  ['ics', ics, (c) => ({ lists: [shape(parseVtodo(c.input, c.name))] })],
  [
    'pasted',
    pasted,
    (c) => {
      const p = parsePasted(c.input, new Date(NOW), {
        language: c.language!,
        dayFirst: c.dayFirst!,
      });
      return { lists: [shape(p)], title: p.title };
    },
  ],
];

/**
 * What the file holds and the output doesn't, though nothing says it's left out. A task may be
 * found by any title it could have; its notes, line by line, anywhere in the task.
 */
function vanished(holds: Built['holds'], out: Output): Built['holds'] {
  if ('error' in out) return [];
  const flat = (s: string) => s.toWellFormed().replace(/\s+/g, ' ').trim();
  const left = out.lists.flatMap((l) => [
    ...l.tasks.map((t) =>
      flat(
        [
          t.title,
          t.body ?? '',
          ...((t.checklist as { text: string }[] | undefined) ?? []).map((i) => i.text),
        ].join('\n'),
      ),
    ),
  ]);
  // Each task in the output stands for one in the file: a matching, not first come first served
  // (a task called "Milk" mustn't use up "Milk and bread").
  const wanted = holds.map((h) => [h.title, ...h.notes].map(flat).filter(Boolean));
  const takenBy = new Map<number, number>();
  const place = (h: number, seen: Set<number>): boolean =>
    left.some((t, at) => {
      if (seen.has(at) || !wanted[h]!.every((w) => t.includes(w))) return false;
      seen.add(at);
      const other = takenBy.get(at);
      if (other !== undefined && !place(other, seen)) return false;
      takenBy.set(at, h);
      return true;
    });
  return holds.filter((_, h) => !place(h, new Set()));
}

describe('importers.fixture.json', () => {
  const data: Record<string, unknown> = { now: NOW, zone: ZONE, seed: SEED };
  const lost: string[] = [];

  for (const [format, arb, parse] of FORMATS) {
    it(`reads the generated ${format} files, losing nothing in them`, { timeout: 600_000 }, () => {
      const cases = fc.sample(arb, { numRuns: COUNT, seed: SEED });
      data[format] = cases.map((c, i) => {
        // ical.js throws its own errors for a value it can't read.
        const output = read(() => parse(c), format === 'ics');
        for (const h of vanished(c.holds, output))
          lost.push(`${format} case ${i}: ${JSON.stringify(h)} of ${JSON.stringify(c.input)}`);
        const { holds: _, input, ...options } = c;
        return { ...options, input, output };
      });
      expect(lost.splice(0).slice(0, 10)).toEqual([]);
    });
  }

  it('holds what the web reads', { timeout: 600_000 }, () => {
    const file = env.IMPORT_FIXTURE ?? (large ? null : committed);
    expect(file, 'IMPORT_CASES needs IMPORT_FIXTURE to write to').not.toBeNull();
    const plain = JSON.parse(JSON.stringify(data)) as unknown;
    if (update || env.IMPORT_FIXTURE) {
      mkdirSync(dirname(file!), { recursive: true });
      writeFileSync(file!, `${JSON.stringify(plain)}\n`);
    }
    expect(JSON.parse(readFileSync(file!, 'utf8'))).toEqual(plain);
  });
});
