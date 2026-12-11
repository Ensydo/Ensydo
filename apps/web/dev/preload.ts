/**
 * After `vite build`: tells the browser up front the files the start needs before its first
 * script runs, as `<link rel="modulepreload">` (and `preload` for their CSS) in the SPA's
 * index.html.
 *
 * SvelteKit's fallback page preloads the entries, the root layout and the page (~30 files), but
 * not what they load lazily on every start, like libsodium. The browser found those an import
 * level at a time once the page's code ran; in the Android app every file costs ~30 ms from the
 * APK (the telemetry's resourceFetch), so each wave did too. Now they're all asked for at
 * once. Files the page names already are left out.
 *
 * MainApp's closure (~110 files, 2 MB) is left out on purpose (QukMTK3k): the page `import()`s
 * MainApp while the start unlocks and reads its data, and Vite's preload helper asks for all of
 * its files then, in one wave (`oneWave` checks the build still does). Named here too, the S23
 * fetched them alongside the page's own files through one shared pipe, and the page's code ran
 * ~100–200 ms later.
 *
 *   node dev/preload.ts [out dir]   (default: WEB_OUT or build; package.json's `build` runs it)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Chunk {
  file: string;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
  isEntry?: boolean;
}

/** What every start loads, by the manifest's keys (their static imports come along) */
const ROOTS = [
  /\/kit\/src\/runtime\/client\/entry\.js$/,
  /client-optimized\/app\.js$/,
  /\/libsodium-wrappers\.mjs$/,
];
/** Every start loads it too, but the page asks for it itself (see above) */
export const APP = 'src/lib/components/app/MainApp.svelte';
/** The routes whose nodes every start loads */
const ROUTES = ['src/routes/+layout.svelte', 'src/routes/[...path]/+page.svelte'];
const MARK = '<!-- start files (dev/preload.ts) -->';

/** Everything a start loads: the roots, the routes' nodes and MainApp, with their imports */
export function startFiles(manifest: Record<string, Chunk>, nodeOf: (key: string) => string) {
  return files(manifest, [...roots(manifest, nodeOf), APP]);
}

/** What index.html names: the start's files but those only MainApp brings */
export function preloads(manifest: Record<string, Chunk>, nodeOf: (key: string) => string) {
  return files(manifest, roots(manifest, nodeOf));
}

/**
 * Throws unless one of the page's scripts names every file of MainApp's closure (Vite's preload
 * helper, `__vite__mapDeps`): without it the browser would find them an import level at a time.
 */
export function oneWave(
  manifest: Record<string, Chunk>,
  nodeOf: (key: string) => string,
  read: (file: string) => string,
) {
  const page = files(manifest, roots(manifest, nodeOf)).js;
  const app = files(manifest, [APP]);
  const names = [...app.js, ...app.css].map((f) => f.split('/').pop()!);
  const best = page
    .map((f) => {
      const text = read(f);
      return names.filter((n) => !text.includes(n));
    })
    .sort((a, b) => a.length - b.length)[0];
  if (!best || best.length)
    throw new Error(
      `preload: no start script asks for all of MainApp's files at once (missing: ${(best ?? names).slice(0, 5).join(', ')}…). ` +
        'Name them in index.html again (APP among the roots).',
    );
}

function roots(manifest: Record<string, Chunk>, nodeOf: (key: string) => string) {
  const keys = Object.keys(manifest);
  const found = (r: RegExp) => keys.filter((k) => r.test(k));
  const nodes = (route: string) => keys.filter((k) => nodeOf(k).includes(route));
  const missing = [
    ...ROOTS.filter((r) => !found(r).length),
    ...(manifest[APP] ? [] : [APP]),
    ...ROUTES.filter((r) => !nodes(r).length),
  ];
  // Renamed or moved: say so, rather than quietly preloading less.
  if (missing.length) throw new Error(`preload: not in the build: ${missing.join(', ')}`);
  return [...ROOTS.flatMap(found), ...ROUTES.flatMap(nodes)];
}

function files(manifest: Record<string, Chunk>, roots: string[]) {
  const seen = new Set<string>();
  const visit = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    for (const i of manifest[k]?.imports ?? []) visit(i);
  };
  roots.forEach(visit);
  const chunks = [...seen].flatMap((k) => manifest[k] ?? []);
  const js = [...new Set(chunks.map((c) => c.file))];
  const css = [...new Set(chunks.flatMap((c) => c.css ?? []))];
  return { js, css };
}

export function inject(html: string, { js, css }: { js: string[]; css: string[] }) {
  if (html.includes(MARK)) throw new Error('preload: index.html has its links already');
  const named = (f: string) => html.includes(`href="/${f}"`);
  const links = [
    MARK,
    ...js.filter((f) => !named(f)).map((f) => `<link rel="modulepreload" href="/${f}" />`),
    ...css.filter((f) => !named(f)).map((f) => `<link rel="preload" href="/${f}" as="style" />`),
  ].join('\n    ');
  return html.replace(/\n( *)<\/head>/, (_, pad: string) => `\n${pad}  ${links}\n${pad}</head>`);
}

/** What `vite build` wrote: its manifest's chunks, and a key's route (for `preloads`) */
export function built(): { manifest: Record<string, Chunk>; nodeOf: (key: string) => string } {
  const manifest = JSON.parse(
    readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8'),
  ) as Record<string, Chunk>;
  // A node's key is its generated file, which re-exports the route's component.
  const nodeOf = (key: string) => {
    if (!/client-optimized\/nodes\/\d+\.js$/.test(key)) return '';
    try {
      return readFileSync(
        join('.svelte-kit/generated', key.split('.svelte-kit/generated/')[1] ?? ''),
        'utf8',
      );
    } catch {
      return '';
    }
  };
  return { manifest, nodeOf };
}

if (import.meta.main) {
  const out = process.argv[2] ?? process.env.WEB_OUT ?? 'build';
  const { manifest, nodeOf } = built();
  oneWave(manifest, nodeOf, (f) => readFileSync(join(out, f), 'utf8'));
  const named = preloads(manifest, nodeOf);
  const page = join(out, 'index.html');
  writeFileSync(page, inject(readFileSync(page, 'utf8'), named));
  console.log(
    `preload: ${named.js.length} scripts and ${named.css.length} stylesheets in ${page} ` +
      `(MainApp's in one wave by the page)`,
  );
}
