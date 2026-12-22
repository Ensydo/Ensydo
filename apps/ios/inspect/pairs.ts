/**
 * The same screens with the same account on Android and iOS, side by side: one HTML page with the
 * pictures in it.
 *
 *   node apps/ios/inspect/pairs.ts <android folder> <ios folder> <light|dark> <out.html>
 *
 * Android's folder is what `apps/android/native/inspect/run --script pairs --theme light` leaves,
 * iOS's the artifact of ios-inspect.yml. Fails when a screen of screens.txt is missing on a side.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [android, ios, theme, out] = process.argv.slice(2);
if (!android || !ios || !theme || !out) {
  console.error('usage: pairs.ts <android folder> <ios folder> <light|dark> <out.html>');
  process.exit(2);
}
const names = readFileSync(join(import.meta.dirname, 'screens.txt'), 'utf8')
  .split('\n')
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split('|')[0]!);
const androidFiles = readdirSync(android);
const iosFiles = new Set(readdirSync(ios));
const missing: string[] = [];

function picture(folder: string, file: string | undefined, what: string): string {
  if (!file) {
    missing.push(what);
    return `<p>no picture</p>`;
  }
  const data = readFileSync(join(folder, file)).toString('base64');
  return `<img alt="${what}" src="data:image/png;base64,${data}">`;
}

const rows = names.map((name) => {
  // `03-today.png`: numbered as they were taken.
  const a = androidFiles.find((f) => f.replace(/^\d+-/, '') === `${name}.png`);
  const i = iosFiles.has(`${name}-${theme}.png`) ? `${name}-${theme}.png` : undefined;
  return `<section><h2>${name}</h2><div>
<figure>${picture(android, a, `${name} on Android`)}<figcaption>Android</figcaption></figure>
<figure>${picture(ios, i, `${name} on iOS`)}<figcaption>iOS</figcaption></figure></div></section>`;
});
writeFileSync(
  out,
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Android and iOS, ${theme}</title>
<meta name="viewport" content="width=device-width">
<style>:root{color-scheme:light dark}body{font:16px system-ui;margin:24px auto;max-width:900px;padding:0 12px}
div{display:flex;gap:16px;align-items:start}figure{margin:0;flex:1;min-width:0}
img{width:100%;border:1px solid #8884;border-radius:12px}figcaption{text-align:center}</style>
<h1>Android and iOS, ${theme}</h1>
${rows.join('\n')}
</html>
`,
);
if (missing.length) {
  console.error(`no picture of: ${missing.join(', ')}`);
  process.exit(1);
}
