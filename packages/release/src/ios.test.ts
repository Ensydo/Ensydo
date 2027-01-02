import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

/** The iOS app is only built on a Mac, which no pull request waits for: what needs none is here. */
const root = resolve(import.meta.dirname, '../../..');

/** Empty when the script is content, else what it says. */
function run(script: string, ...args: string[]): string {
  try {
    execFileSync(process.execPath, [join(root, 'apps/ios/scripts', script), ...args], {
      stdio: 'pipe',
    });
    return '';
  } catch (e) {
    return String((e as { stderr?: Buffer }).stderr) || String(e);
  }
}

test('every text of the iOS app has its German, and nothing else does', () => {
  expect(run('strings.ts')).toBe('');
});

/** What a text's placeholders take, in the order of its arguments; one that iOS can't read is `?`. */
function placeholders(text: string): string[] {
  const all = [
    ...text.replaceAll('%%', '').matchAll(/%(?:(\d+)\$)?(#@\w+@|@|l{0,2}[duxf]|\.\d+f|arg)?/g),
  ].map(([, at, kind], i) => ({ at: at ? Number(at) : i + 1, kind: kind ?? '?' }));
  return all.sort((a, b) => a.at - b.at).map(({ at, kind }) => `${at}${kind}`);
}

test('every translation of the iOS app takes what its source takes', () => {
  type Texts = { stringUnit?: { value: string }; variations?: Record<string, Texts> };
  const wrong: string[] = [];
  for (const name of [
    'Ensydo/Localizable',
    'Ensydo/InfoPlist',
    'EnsydoShare/Localizable',
    'EnsydoWidget/Localizable',
  ]) {
    const { strings } = JSON.parse(
      readFileSync(join(root, `apps/ios/${name}.xcstrings`), 'utf8'),
    ) as { strings: Record<string, { localizations?: Record<string, Texts> }> };
    for (const [key, { localizations }] of Object.entries(strings)) {
      const source = placeholders(name === 'Ensydo/InfoPlist' ? '' : key);
      const look = (at: unknown, varies: boolean): void => {
        if (typeof at !== 'object' || at === null) return;
        for (const [inside, one] of Object.entries(at)) {
          if (inside === 'stringUnit') {
            const has = placeholders((one as { value: string }).value);
            // A singular may say "a task" where the others say how many.
            const right = varies
              ? has.every((it) => source.includes(it) || it.endsWith('arg'))
              : has.join() === source.join();
            if (!right) wrong.push(`${key} → ${(one as { value: string }).value}`);
          } else look(one, varies || inside === 'variations' || inside === 'substitutions');
        }
      };
      look(localizations, false);
    }
  }
  expect(wrong).toEqual([]);
});

test('Android takes every screen the two apps are compared on', () => {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const screens = [...read('apps/ios/inspect/screens.txt').matchAll(/^([^#|\n]+)\|/gm)];
  const shots = [
    ...read('apps/android/native/inspect/steps/pairs.steps').matchAll(/^shot (\S+)$/gm),
  ];
  expect(screens.map((m) => m[1]).sort()).toEqual(shots.map((m) => m[1]).sort());
});

// @feature:billing.plan-notices
test('the iOS app has words for all the core says of the plan, and names no other store', () => {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const [core = ''] = read('crates/ensydo-core/src/features/plan.rs').split('#[cfg(test)]');
  const page = read('apps/ios/Ensydo/Screens/PlanPage.swift');
  const said = new Set([...core.matchAll(/"((?:notice|plan|sync_trial)_\w+)"/g)].map((m) => m[1]));
  expect(said.size).toBeGreaterThan(30);
  // The button has its own.
  said.delete('sync_trial_go');
  expect([...said].filter((name) => !page.includes(`case "${name}":`))).toEqual([]);
  expect(read('apps/ios/Ensydo/Localizable.xcstrings')).not.toMatch(/Google Play|Play Store/);
});

test("the iOS app's colours, type, corners and motion are the Android app's", () => {
  expect(run('tokens.ts', '--check')).toBe('');
});

test("every icon the iOS app names is Lucide's, and named once", () => {
  expect(run('glyphs.ts')).toBe('');
});

// @feature:settings.licenses
test("the iOS app's open-source licenses all have their text", () => {
  expect(run('licenses.ts')).toBe('');
});

test('every UI test of the iOS tour is one its workflow runs', () => {
  const dir = join(root, 'apps/ios/EnsydoUITests');
  const tour = readdirSync(dir)
    .map((name) => (name.endsWith('.swift') ? readFileSync(join(dir, name), 'utf8') : ''))
    .filter((text) => /(class|extension) TourTests\b/.test(text))
    .join('\n');
  const shots = readFileSync(join(root, 'apps/ios/scripts/shots.sh'), 'utf8');
  const written = [...tour.matchAll(/func (test\w+)\(/g)].map((m) => m[1]);
  const runs = [...(/^tests="([^"]*)"/m.exec(shots)?.[1] ?? '').matchAll(/ (test\w+)/g)];
  expect(runs.map((m) => m[1]).sort()).toEqual(written.sort());
});

test.each([
  ['Ensydo', 10],
  ['EnsydoShare', 1],
  ['EnsydoWidget', 0],
])('the iOS privacy manifest of %s says it once each, with a purpose, and no tracking', (of, n) => {
  const manifest = readFileSync(join(root, `apps/ios/${of}/PrivacyInfo.xcprivacy`), 'utf8');
  expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  expect(manifest).not.toMatch(/Tracking<\/key>\s*<true\/>/);
  const types = [
    ...manifest.matchAll(
      /<string>(NSPrivacy(?:CollectedDataType(?!Purpose)|AccessedAPICategory)\w+)</g,
    ),
  ].map(([, type]) => type);
  expect(types.length).toBe(n);
  expect(new Set(types).size).toBe(types.length);
  // Each with one of its own reasons: what's collected, and Apple's codes for its APIs.
  const entries = [...manifest.matchAll(/\t\t<dict>\n([\s\S]*?)\n\t\t<\/dict>/g)].map(
    ([, entry]) => entry,
  );
  expect(entries.length).toBe(types.length);
  // Only the app reads files the person picked.
  expect(manifest.includes('3B52.1')).toBe(of === 'Ensydo');
  for (const entry of entries) {
    expect(entry).toMatch(
      /<key>NSPrivacyCollectedDataTypePurposes<\/key>\s*<array>\s*(<string>NSPrivacyCollectedDataTypePurpose\w+<\/string>\s*)+<\/array>|UserDefaults[\s\S]*<string>CA92\.1<|FileTimestamp[\s\S]*<string>C617\.1<|DiskSpace[\s\S]*<string>E174\.1</,
    );
  }
});

const PRODUCTS = 'build/dd/Build/Products';
/** A copy of apps/ios/scripts in `dir`, with an app as build.sh would have left it. */
function built(dir: string) {
  cpSync(join(root, 'apps/ios/scripts'), join(dir, 'scripts'), { recursive: true });
  const app = join(dir, PRODUCTS, 'Debug-iphonesimulator/Ensydo.app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'Ensydo'), '#!/bin/sh\necho runs\n', { mode: 0o755 });
  writeFileSync(join(dir, PRODUCTS, 'Ensydo.xctestrun'), 'how to run the tests');
  return app;
}

/** What a part of shots.sh does, on stand-ins for the Mac's commands: its pictures and its tests.
 * `recorder` is what records a test, in JavaScript, with the video's path as its argument; `nap` is
 * what the script's short waits take, in seconds; `drags`: the simulator's drag service starts;
 * `fails`: the test that fails. */
function shots(part: string, recorder = '', nap = 0, drags = true, fails = '') {
  const dir = mkdtempSync(join(tmpdir(), 'ensydo-shots-'));
  built(dir);
  const command = (name: string, body: string) =>
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  command('sleep', nap ? `exec /bin/sleep ${nap}` : '');
  writeFileSync(join(dir, 'recorder.cjs'), recorder);
  command(
    'xcrun',
    `case "$*" in
      *"list devices"*) echo "    iPhone 17 Pro (00000000-0000-0000-0000-000000000000) (Booted)" ;;
      *"launchctl list"*)
        printf '%s\\t0\\t%s\\n' 123 com.ensydo.ios ${drags ? 456 : '-'} com.apple.DragUI.druid ;;
      *screenshot*) echo $RANDOM$RANDOM$RANDOM >"\${@: -1}" ;;
      *recordVideo*) exec '${process.execPath}' '${join(dir, 'recorder.cjs')}' "\${@: -1}" ;;
    esac`,
  );
  command(
    'xcodebuild',
    `for a; do case $a in -only-testing:*)
      t="Test Case '-[EnsydoUITests.TourTests \${a##*/}]'"
      echo "$t started."
      # As TourTests' setUp does.
      for _ in {1..200}; do
        [ "$(cat "$TEST_RUNNER_READY" 2>/dev/null)" = "\${a##*/}" ] && break
        /bin/sleep 0.05
      done
      rm "$TEST_RUNNER_READY" || exit 1
      echo " | \${a##*/} begins, kept: $(cd '${join(dir, 'out')}' && ls | grep -c 'Ensydo.txt')"
      if [ "\${a##*/}" = '${fails}' ]; then echo "$t failed (1.0 seconds)."
      else echo "$t passed (1.0 seconds)."; fi ;;
    esac; done`,
  );
  command('pgrep', 'echo 1');
  // Takes its time, as on a busy Mac.
  command('sample', `/bin/sleep 0.5; echo stack >"\${@: -1}"`);
  const out = join(dir, 'out');
  try {
    const printed = execFileSync('bash', [join(dir, 'scripts/shots.sh'), out, part], {
      encoding: 'utf8',
      env: { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH}` },
      // One that waits for ever fails, rather than taking the whole run with it.
      timeout: 100_000,
      killSignal: 'SIGKILL',
    });
    return {
      videos: readdirSync(out).filter(
        (name) => name.endsWith('.mp4') && readFileSync(join(out, name), 'utf8') === 'whole',
      ),
      pictures: readdirSync(out).filter((name) => name.endsWith('.png')),
      tests: [...printed.matchAll(/TourTests (test\w+)\]' passed/g)].map((m) => m[1]),
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test('a recorder that is slow to start still gets its videos, and one that never stops holds nobody up', () => {
  const all = shots('tests-2').tests;
  const slow = shots(
    'tests-2',
    `setInterval(() => {}, 1000);
    setTimeout(() => {
      process.on('SIGINT', () => {
        require('node:fs').writeFileSync(process.argv[2], 'whole');
        process.exit();
      });
      console.error('Recording started');
    }, 200);`,
    0.05,
  );
  expect(slow.tests).toEqual(all);
  expect(slow.videos).toHaveLength(all.length);

  const stuck = shots('tests-2', `process.on('SIGINT', () => {}); setInterval(() => {}, 1000);`);
  expect(stuck.tests).toEqual(all);
  expect(stuck.videos).toEqual([]);
}, 120_000);

test("a UI test begins only once the failed one before it has its logs and the simulator's stacks", () => {
  const [first, second] = shots('tests-2').tests;
  let said = '';
  try {
    shots('tests-2', '', 0, true, first);
  } catch (e) {
    said = (e as { stdout: string }).stdout;
  }
  expect(said).toContain(` | ${first} begins, kept: 0\n`);
  expect(said).toContain(` | ${second} begins, kept: 1\n`);
  const tour = readFileSync(join(root, 'apps/ios/EnsydoUITests/TourTests.swift'), 'utf8');
  expect(tour).toContain('environment["READY"]');
}, 60_000);

test("no UI test runs before the simulator's drag service does", () => {
  expect(shots('tests-2').tests.length).toBeGreaterThan(5);
  expect(() => shots('tests-2', '', 0, false)).toThrow(/drag service didn't start/);
  // Pictures drag nothing.
  expect(shots('pictures', '', 0, false).pictures.length).toBeGreaterThan(100);
}, 60_000);

test('the parts of the iOS run take every picture and run every test, each once', () => {
  const all = shots('all');
  expect(all.pictures.length).toBeGreaterThan(100);
  expect(all.tests.length).toBeGreaterThan(30);
  const names = ['pictures', 'tests-1', 'tests-2', 'tests-3', 'tests-4', 'tests-5', 'tests-6'];
  const parts = names.map((part) => shots(part));
  expect(parts.map((p) => p.pictures)).toEqual([all.pictures, [], [], [], [], [], []]);
  expect(parts[0]!.tests).toEqual([]);
  expect(parts.flatMap((p) => p.tests).sort()).toEqual(all.tests.sort());

  // The sixths take about as long as each other, by the seconds in the list (40 where it has none).
  const script = readFileSync(join(root, 'apps/ios/scripts/shots.sh'), 'utf8');
  const slow = new Map(
    [...script.matchAll(/ (test\w+) (\d+)\b/g)].map((m) => [m[1], Number(m[2])]),
  );
  const took = parts.slice(1).map((p) => p.tests.reduce((n, t) => n + (slow.get(t) ?? 40), 0));
  expect(slow.size).toBeGreaterThan(5);
  expect(Math.max(...took) - Math.min(...took)).toBeLessThan(60);
  // A slow machine takes half as long again: still well within the job's 45 minutes.
  expect(Math.max(...took)).toBeLessThan(25 * 60);
  const ios = readFileSync(join(root, '.github/workflows/ios.yml'), 'utf8');
  expect(ios).toContain(`part: [${names.join(', ')}]`);
}, 60_000);

// Once a launch was sent Shift or Command, later ones in that simulator never get them (shots.sh).
test('a UI test that presses Shift or Command is the only one in its simulator, and launches once', () => {
  const dir = join(root, 'apps/ios/EnsydoUITests');
  const pressing = readdirSync(dir)
    .filter((name) => name.endsWith('.swift'))
    .flatMap((name) => readFileSync(join(dir, name), 'utf8').split(/^(?= {0,2}\S.*\bfunc )/m))
    // Any way to press one, a helper's too: `modifierFlags: []` is the one that presses none.
    .filter((part) => /modifier/i.test(part.replaceAll(/\bmodifierFlags: \[\]/g, '')));
  const names = pressing.map((part) => /func (\w+)/.exec(part)?.[1]).sort();
  const script = readFileSync(join(root, 'apps/ios/scripts/shots.sh'), 'utf8');
  const marked = [...script.matchAll(/ (test\w+) \d+ modifiers\b/g)].map((m) => m[1]);
  expect(names).toEqual(marked.toSorted());
  expect(marked.length).toBeGreaterThan(1);
  for (const part of pressing) expect(part.match(/\blaunch\(|\.start\(\)/g)).toHaveLength(1);

  const parts = [1, 2, 3, 4, 5, 6].map((n) => shots(`tests-${n}`).tests);
  for (const tests of parts) {
    expect(tests.filter((test) => marked.includes(test)).length).toBeLessThan(2);
  }
  expect(
    parts
      .flat()
      .filter((test) => marked.includes(test))
      .sort(),
  ).toEqual(marked.toSorted());
}, 60_000);

// ios.yml builds once and hands the app to its other jobs.
test('the built app goes to another Mac whole, still executable, and only as it was built', () => {
  const [from, to] = ['from', 'to'].map((n) => mkdtempSync(join(tmpdir(), `ensydo-${n}-`)));
  const pack = join(from!, 'products.tgz');
  const products = (dir: string, ...args: string[]) =>
    execFileSync('bash', [join(dir, 'scripts/products.sh'), ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  try {
    writeFileSync(join(built(from!), '../Kit.swiftmodule'), 'for the compiler');
    const sum = products(from!, 'pack', pack);
    expect(sum).toMatch(/^[0-9a-f]{64}$/);

    const app = built(to!);
    writeFileSync(join(app, 'left-over'), 'of an older build');
    expect(products(to!, 'unpack', pack, sum)).toBe(`${PRODUCTS}/Ensydo.xctestrun`);
    expect(execFileSync(join(app, 'Ensydo'), { encoding: 'utf8' })).toBe('runs\n');
    expect(existsSync(join(app, 'left-over'))).toBe(false);
    expect(existsSync(join(app, '../Kit.swiftmodule'))).toBe(false);

    appendFileSync(pack, 'x');
    expect(() => products(to!, 'unpack', pack, sum)).toThrow(/isn't what was built/);
    rmSync(join(from!, PRODUCTS), { recursive: true });
    expect(() => products(from!, 'pack', pack)).toThrow(/run build.sh first/);
  } finally {
    for (const dir of [from!, to!]) rmSync(dir, { recursive: true });
  }
});

test("the iOS workflow builds once, and its other jobs run that build and no other run's", () => {
  const read = (name: string) => readFileSync(join(root, '.github/workflows', name), 'utf8');
  const ios = read('ios.yml');
  expect(ios.match(/scripts\/build\.sh/g)).toHaveLength(1);
  expect(ios.match(/scripts\/core\.sh sim/g)).toHaveLength(1);
  // The pictures and tests, and the inspection.
  expect(ios.match(/products\.sh unpack .* "\$SUM"$/gm)).toHaveLength(2);
  expect(ios.match(/SUM: \$\{\{ needs\.build\.outputs\.sum \}\}/g)).toHaveLength(2);
  expect(ios).not.toMatch(/run-id:|github-token:/);
  expect(read('ios-inspect.yml')).toMatch(
    /uses: \.\/\.github\/workflows\/ios\.yml\n {4}with:\n {6}what: inspection\n$/,
  );
});

test('a held row’s menu has only the app’s own pictures', () => {
  // iOS reads its symbols from the disk as the menu is made; a hold it waits for too long opens nothing.
  const menu = readFileSync(join(root, 'apps/ios/Ensydo/Screens/TaskMenu.swift'), 'utf8');
  const parts = readFileSync(join(root, 'apps/ios/Ensydo/Look/CardParts.swift'), 'utf8');
  const priorities = /struct Priorities: View \{[\s\S]*?\n\}/.exec(parts)?.[0];
  expect(priorities).toContain('ForEach');
  expect(menu + priorities).not.toMatch(/systemImage|systemName/);
});

test('a part whose app still copied its log to xcodebuild is red', () => {
  // The main thread writes the copies: once for so long that iOS took the keyboard away.
  const dir = mkdtempSync(join(tmpdir(), 'tally-'));
  const script = join(root, 'apps/ios/scripts/tally.py');
  const tell = (notes: string) => {
    writeFileSync(join(dir, 'notes'), notes);
    writeFileSync(join(dir, 'says'), '');
    const args = [script, 'tell', 'tests-1', join(dir, 'notes'), join(dir, 'says')];
    return spawnSync('python3', args, { encoding: 'utf8' });
  };
  const note = (frame: string) =>
    execFileSync(
      'python3',
      [
        '-c',
        'import sys, json; sys.path.insert(0, sys.argv[1]); import tally;' +
          'print(tally.note("keys", [1, 2], json.loads(sys.argv[2])))',
        join(root, 'apps/ios/scripts'),
        JSON.stringify([{ from: 1, to: 3, looks: [{ at: 1, stack: ['writev', frame] }] }]),
      ],
      { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } },
    );
  try {
    const off = tell(note('drawing'));
    expect(off.stdout).toContain('1 tests, 2 touches');
    expect(off.stdout).toContain(
      '1 looks at standstills in 1 of them, log copied to xcodebuild in none,',
    );
    expect(off.status).toBe(0);
    const on = tell(note('_os_log_impl_mirror_to_stderr') + note('drawing'));
    expect(on.stdout).toContain('log copied to xcodebuild in keys,');
    expect(on.status).toBe(1);
    // Logs that can't be read hide nothing.
    const unread = tell('login\n' + note('drawing'));
    expect(unread.stdout).toContain('counted: tests-1: 2 tests');
    expect(unread.stdout).toContain('logs not read of login\n');
    expect(unread.status).toBe(1);
    // A part that ended before its first test is red by its tests, not by this.
    expect(tell('').status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true });
  }
  // And no test starts the app in another way, whatever it calls it.
  const tests = join(root, 'apps/ios/EnsydoUITests');
  const starts = readdirSync(tests).flatMap((name) =>
    [
      ...readFileSync(join(tests, name), 'utf8').matchAll(/^.*(?:\.launch|\.activate)\(\).*$/gm),
    ].map(([line]) => `${name}: ${line.trim()}`),
  );
  expect(starts).toEqual([
    // The Files app, `com.apple.DocumentsApp`, once in a new simulator.
    'BackupTour.swift: app.launch()',
    // Back to the app the test started with launchUncopied: started again, it has the same environment.
    'TourTests.swift: app.activate()',
    'TourTests.swift: app.activate()',
    // Safari, whose page shares to the app.
    'TourTests.swift: safari.activate()',
    'TourTests.swift: app.activate()',
  ]);
});

test('a standstill the log has dropped is never told as none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'still-'));
  const stood = (from: number, seconds: number) => ({
    from,
    to: from + seconds,
    computed: 0,
    looks: [{ at: from, stack: ['drawing'] }],
  });
  const tell = (stills: unknown[]) => {
    writeFileSync(join(dir, 'touches.json'), JSON.stringify([{ down: 100, up: 100.1 }]));
    writeFileSync(join(dir, 'still.json'), JSON.stringify(stills));
    const script = join(root, 'apps/ios/scripts/still.py');
    const logs = [join(dir, 'touches.json'), join(dir, 'still.json')];
    return execFileSync('python3', [script, 'name', ...logs], { encoding: 'utf8' });
  };
  const late = Array.from({ length: 30 }, (_, i) => stood(200 + i, 0.2));
  const long = Array.from({ length: 10 }, (_, i) => stood(50 + i, 1 + i / 10));
  try {
    expect(tell(late)).toContain('the app never stood still');
    // As many as it keeps: some may be gone.
    expect(tell([...long, ...late])).toContain("under 1.00 s aren't in the log any more");
    expect(tell([...long, ...late])).not.toContain('never stood still');
    // A long one is still there, however many came after it.
    expect(tell([...long.slice(1), stood(100.5, 7.2), ...late])).toContain('from +0.50 to +7.70 s');
  } finally {
    rmSync(dir, { recursive: true });
  }
});
