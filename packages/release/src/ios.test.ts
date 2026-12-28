import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  for (const name of ['Ensydo/Localizable', 'Ensydo/InfoPlist', 'EnsydoShare/Localizable']) {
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

/** What a part of shots.sh does, on stand-ins for the Mac's commands: its pictures and its tests. */
function shots(part: string) {
  const dir = mkdtempSync(join(tmpdir(), 'ensydo-shots-'));
  const command = (name: string, body: string) =>
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  command('sleep', '');
  command(
    'xcrun',
    `case "$*" in
      *"list devices"*) echo "    iPhone 17 Pro (00000000-0000-0000-0000-000000000000) (Booted)" ;;
      *"launchctl list"*) echo com.ensydo.ios ;;
      *screenshot*) echo $RANDOM$RANDOM$RANDOM >"\${@: -1}" ;;
    esac`,
  );
  command(
    'xcodebuild',
    `for a; do case $a in -only-testing:*)
      t="Test Case '-[EnsydoUITests.TourTests \${a##*/}]'"
      echo "$t started."; echo "$t passed (1.0 seconds)." ;;
    esac; done`,
  );
  const out = join(dir, 'out');
  try {
    const printed = execFileSync('bash', [join(root, 'apps/ios/scripts/shots.sh'), out, part], {
      encoding: 'utf8',
      env: { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH}` },
    });
    return {
      pictures: readdirSync(out).filter((name) => name.endsWith('.png')),
      tests: [...printed.matchAll(/TourTests (test\w+)\]' passed/g)].map((m) => m[1]),
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test('the parts of the iOS run take every picture and run every test, each once', () => {
  const all = shots('all');
  expect(all.pictures.length).toBeGreaterThan(100);
  expect(all.tests.length).toBeGreaterThan(30);
  const parts = ['pictures', 'tests-1', 'tests-2'].map(shots);
  expect(parts.map((p) => p.pictures.length)).toEqual([all.pictures.length, 0, 0]);
  expect(parts[0]!.tests).toEqual([]);
  expect(parts.flatMap((p) => p.tests).sort()).toEqual(all.tests.sort());
}, 60_000);
