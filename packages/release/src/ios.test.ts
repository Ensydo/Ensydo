import { execFileSync } from 'node:child_process';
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

test("the iOS app's colours are the web's", () => {
  expect(run('tokens.ts', '--check')).toBe('');
});
