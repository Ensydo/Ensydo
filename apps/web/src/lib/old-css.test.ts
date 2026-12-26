// @vitest-environment happy-dom
/** static/old-css.js: the app's stylesheets for browsers without CSS round() (ebt9X8Du). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { wholePixels } from './whole-pixels';

const script = readFileSync(join(import.meta.dirname, '../../static/old-css.js'), 'utf8');
let files: Record<string, string> = {};

/** What `css` becomes: the copy after its link, or nothing when the link is used as it is */
async function read(css: string, status = 200) {
  files = { 'https://app.example/_app/a.css': css };
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      status = status;
      responseText = '';
      open(_: string, url: string) {
        this.responseText = files[url] ?? '';
      }
      send() {}
    },
  );
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://app.example/_app/a.css';
  document.head.append(link);
  await new Promise((r) => setTimeout(r, 0));
  const copy = link.nextElementSibling;
  expect(link.media).toBe(copy ? 'not all' : '');
  return copy?.textContent;
}

beforeAll(() => {
  // The link itself isn't fetched here.
  (
    window as unknown as { happyDOM: { settings: Record<string, unknown> } }
  ).happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
  new Function(script)();
});
afterEach(() => {
  document.head.replaceChildren();
  vi.unstubAllGlobals();
});

it('takes the rounding out of every spacing', async () => {
  expect(await read(wholePixels('.mt-5{margin-top:calc(var(--spacing) * 5)}'))).toBe(
    '.mt-5{margin-top:calc(calc(var(--spacing) * 5))}',
  );
  expect(await read(wholePixels('.p-1{padding:var(--spacing)}'))).toBe(
    '.p-1{padding:calc(var(--spacing))}',
  );
});

it('knows the strategies, sums and nesting', async () => {
  expect(await read(':root{--a:round(up, .15rem, 1px);--b:round(1.4 * .875rem, 1px)}')).toBe(
    ':root{--a:calc(.15rem);--b:calc(1.4 * .875rem)}',
  );
  expect(await read('.x{margin:calc((round(up,1rem,2px) - 1.25rem)/2)!important}')).toBe(
    '.x{margin:calc((calc(1rem) - 1.25rem)/2)!important}',
  );
  expect(await read('.x{width:round(max(1px, round(var(--a, 2px), 1px)), 2px)}')).toBe(
    '.x{width:calc(max(1px, calc(var(--a, 2px))))}',
  );
});

it('leaves class names alone, and finds the files next to the stylesheet', async () => {
  expect(await read('.gap-\\[round\\(1rem\\,1px\\)\\]{gap:round(1rem,1px)}')).toBe(
    '.gap-\\[round\\(1rem\\,1px\\)\\]{gap:calc(1rem)}',
  );
  expect(await read('@font-face{src:url(../f/a.woff2)}.x{top:round(1em,1px);cursor:url(#m)}')).toBe(
    '@font-face{src:url("https://app.example/f/a.woff2")}.x{top:calc(1em);cursor:url(#m)}',
  );
});

it("leaves a stylesheet without rounding, or one it can't read, as it is", async () => {
  expect(await read('.x{top:1px}')).toBeUndefined();
  expect(await read('.x{top:round(1em,1px)}', 404)).toBeUndefined();
});
