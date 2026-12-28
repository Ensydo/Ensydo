import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ahead, precompress } from '../../../dev/precompress.ts';

let dir: string;
let store: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'precompress-'));
  store = mkdtempSync(join(tmpdir(), 'precompress-store-'));
});
afterEach(() => {
  for (const d of [dir, store]) rmSync(d, { recursive: true, force: true });
});

const text = 'the same words, again and again. '.repeat(200);

it('writes a brotli and a gzip copy of what gets smaller, and leaves the rest', async () => {
  writeFileSync(join(dir, 'a.js'), text);
  writeFileSync(join(dir, 'tiny.js'), 'a');
  writeFileSync(join(dir, 'font.woff2'), text);
  expect(await precompress(dir)).toEqual({ done: 1, taken: 0 });
  expect(readdirSync(dir).sort()).toEqual(['a.js', 'a.js.br', 'a.js.gz', 'font.woff2', 'tiny.js']);
  expect(brotliDecompressSync(readFileSync(join(dir, 'a.js.br'))).toString()).toBe(text);
  expect(gunzipSync(readFileSync(join(dir, 'a.js.gz'))).toString()).toBe(text);
});

it('takes a file compressed ahead by its contents, whatever the build named it', async () => {
  writeFileSync(join(dir, 'runtime.wasm'), text);
  await ahead(store, [join(dir, 'runtime.wasm')]);
  // Marked, so that a copy from the store can be told from one made now.
  for (const f of readdirSync(store)) writeFileSync(join(store, f), `ahead ${f.slice(-3)}`);
  rmSync(join(dir, 'runtime.wasm'));
  writeFileSync(join(dir, 'runtime.B5Yc7dP4.wasm'), text);
  writeFileSync(join(dir, 'runtime.js'), `${text}changed`);
  expect(await precompress(dir, store)).toEqual({ done: 2, taken: 1 });
  expect(readFileSync(join(dir, 'runtime.B5Yc7dP4.wasm.br'), 'utf8')).toBe('ahead .br');
  expect(readFileSync(join(dir, 'runtime.B5Yc7dP4.wasm.gz'), 'utf8')).toBe('ahead .gz');
  expect(brotliDecompressSync(readFileSync(join(dir, 'runtime.js.br'))).toString()).toBe(
    `${text}changed`,
  );
});
