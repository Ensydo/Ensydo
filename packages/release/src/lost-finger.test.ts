import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

/** apps/ios/scripts/lost-finger.py on what backboardd really said around two lost fingers (the second
 * after four good gestures). The app's own touches and xcodebuild's lines are made up to go with them:
 * those two runs tapped on purpose, and kept none. */
const root = resolve(import.meta.dirname, '../../..');
const at = (time: string) => Date.parse(`${time}Z`) / 1000;
const first = {
  says: readFileSync(join(import.meta.dirname, 'lost-finger/first.txt'), 'utf8'),
  down: at('2027-01-01T23:56:47.930'),
  lost: at('2027-01-01T23:56:48.102'),
};
const second = {
  says: readFileSync(join(import.meta.dirname, 'lost-finger/second.txt'), 'utf8'),
  down: at('2027-01-02T03:04:17.883'),
  lost: at('2027-01-02T03:04:18.054'),
};
/** How far the clock that touches go by is behind. */
const clock = 1_000_000;
type Touch = { down: number; reached: number; up?: number; lifted?: number; carried?: number };
const lost = ({ down, lost }: typeof first): Touch => ({
  down: down - clock,
  reached: down - clock + 0.02,
  lifted: lost - clock,
});
const line = (name: string, what: string) =>
  `Test Case '-[EnsydoUITests.TourTests ${name}]' ${what}.\n`;
const error = '/a/TourTests.swift:1: error: -[EnsydoUITests.TourTests testAsk] : no answer\n';

function tell(
  one: typeof first,
  {
    says = one.says,
    touches = [lost(one)],
    stills = [] as { from: number; to: number }[],
    errors = error,
    after = '',
  } = {},
) {
  const out = mkdtempSync(join(tmpdir(), 'ensydo-finger-'));
  try {
    const file = (name: string, text: string) => {
      writeFileSync(join(out, name), text);
      return join(out, name);
    };
    const failed = { name: 'ask', test: 'testAsk', from: one.down - 20, to: one.lost + 20, clock };
    file('failed.jsonl', `${JSON.stringify(failed)}\n`);
    file('ask-touches.json', JSON.stringify(touches));
    file('ask-still.json', JSON.stringify(stills));
    const log = `${line('testOther', 'passed (1.0 seconds)')}${line('testAsk', 'started')}${errors}${line('testAsk', 'failed (9.0 seconds)')}${after}`;
    return execFileSync(
      'python3',
      [
        join(root, 'apps/ios/scripts/lost-finger.py'),
        'tell',
        file('says.txt', `Filtering the log data using "…"\n${says}`),
        file('tests.log', log),
      ],
      { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', OUT: out } },
    ).trim();
  } finally {
    rmSync(out, { recursive: true });
  }
}
/** The log without the lines that say this. */
const without = (one: typeof first, what: RegExp) => ({
  says: one.says
    .split('\n')
    .filter((it) => !what.test(it))
    .join('\n'),
});

test('both lost fingers of which everything was kept are named, and stay red', () => {
  for (const one of [first, second]) {
    expect(tell(one)).toMatch(/^\| lost finger: testAsk: this form, .*It stays red/);
  }
});

test('a good gesture and a test red for another reason are not', () => {
  const good = second.says.split('\n').filter((it) => it.slice(11, 21) < '03:04:17.5');
  expect(good.filter((it) => it.includes('init: '))).toHaveLength(4);
  const down = at('2027-01-02T03:04:17.191') - clock;
  const touches = [{ down, reached: down + 0.02, up: down + 0.07 }];
  expect(tell(second, { says: good.join('\n'), touches })).toContain(
    'not this form: 0 fingers were taken away',
  );
});

test('without one of its marks it is not this form', () => {
  for (const one of [first, second]) {
    const marks: [RegExp, string][] = [
      [/unknown digitizer/, 'never called unknown'],
      [/skipping event/, 'no event of it was skipped'],
      [/canceling paths/, '0 fingers were taken away'],
      [/digitizer did disappear/, "had isn't said"],
      [/init: /, 'set up 0 times'],
      [/./, "isn't there from the test's first touch on"],
    ];
    for (const [mark, why] of marks) {
      const said = tell(one, without(one, mark));
      expect(said).toContain('not this form: ');
      expect(said).toContain(why);
    }
  }
  // Set up twice, but by the same thread.
  const says = first.says.replaceAll('[1654:12864]', '[1654:120e6]');
  expect(tell(first, { says })).toContain('set up 2 times by 1 threads');
  const gaps = first.says.replace('\n', '\n=== Messages dropped during live streaming\n');
  expect(tell(first, { says: gaps })).toContain('has gaps');
});

test('whatever else went wrong keeps it from being this form', () => {
  const it = lost(first);
  const not = (why: string, what: Parameters<typeof tell>[1]) => {
    const said = tell(first, what);
    expect(said).toContain('not this form: ');
    expect(said).toContain(why);
  };
  not('kept no log', { touches: [] });
  not('had it let go', { touches: [{ ...it, up: it.down + 0.07 }] });
  not("didn't lose it then", { touches: [{ ...it, lifted: it.down + 0.05 }] });
  not("didn't lose it then", { touches: [{ ...it, carried: it.down + 0.1 }] });
  const next = { down: it.down + 2, reached: it.down + 2.02, up: it.down + 2.07 };
  not("isn't the last touch", { touches: [it, next] });
  not('stood still', { stills: [{ from: it.down - 1, to: it.down + 0.05 }] });
  not('2 things went wrong', { errors: error + error });
  not('2 tests failed here', { after: line('testOther', 'failed (2.0 seconds)') });
  const keyboard =
    '2027-01-01 23:56:50.000 Df Ensydo[1:2] handleKeyboardChange: resignFirstResponder\n';
  not('took the keyboard', { says: first.says + keyboard });
});

test('both runs listen for everything the marks are read from', () => {
  for (const script of ['scripts/shots.sh', 'inspect/inspect.sh']) {
    const text = readFileSync(join(root, 'apps/ios', script), 'utf8');
    const [, asked = ''] = /process == "backboardd" AND \(([^']*)\)\)?'/.exec(text) ?? [];
    const words = [...asked.matchAll(/eventMessage CONTAINS "([^"]+)"/g)].map((m) => m[1]!);
    expect(words).toHaveLength(5);
    for (const said of (first.says + second.says).trim().split('\n')) {
      expect(words.some((word) => said.includes(word))).toBe(true);
    }
  }
});
