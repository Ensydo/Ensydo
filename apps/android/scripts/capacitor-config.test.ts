import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

const android = join(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(join(android, 'capacitor.config.json'), 'utf8')) as object;
const capacitor = readFileSync(
  join(
    dirname(createRequire(import.meta.url).resolve('@capacitor/android/package.json')),
    'capacitor/src/main/java/com/getcapacitor/CapConfig.java',
  ),
  'utf8',
);

/** The config's value where Capacitor's Android code looks for `field` (it ignores one put elsewhere). */
function read(field: string): unknown {
  const key = capacitor.match(
    new RegExp(`\\b${field} = JSONUtils\\.\\w+\\(\\s*configJSON,\\s*"([^"]+)"`),
  )?.[1];
  expect(key, `the key Capacitor reads ${field} from`).toBeTruthy();
  return key!
    .split('.')
    .reduce<unknown>((at, k) => (at as Record<string, unknown> | undefined)?.[k], config);
}

it('a WebView too old for the app gets the page that says to update it (gAfMCJeR)', () => {
  expect(read('minWebViewVersion')).toBe(111);
  const page = read('errorPath');
  expect(page).toBe('webview-outdated.html');
  expect(existsSync(join(android, '../web/static', String(page)))).toBe(true);
});
