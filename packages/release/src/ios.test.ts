import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

test('Android takes every screen the two apps are compared on', () => {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const screens = [...read('apps/ios/inspect/screens.txt').matchAll(/^([^#|\n]+)\|/gm)];
  const shots = [
    ...read('apps/android/native/inspect/steps/pairs.steps').matchAll(/^shot (\S+)$/gm),
  ];
  expect(screens.map((m) => m[1]).sort()).toEqual(shots.map((m) => m[1]).sort());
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
