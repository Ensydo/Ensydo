/**
 * After `vite build`: fails when a script every start loads holds a part of the app meant to load
 * later (lib/lazy.svelte.ts: what MainApp and MainPane `import()`; a static import of one
 * elsewhere would pull it back into the start, gMBTv5sg), or lab code: the motion lab
 * (`src/lib/motion-lab`, but its `stage-env.ts`, which the start asks whether it's the stage),
 * the labs' own components (`src/lib/components/dev`) or their pages (`src/routes/dev`). Their
 * scenario table once came along through the hooks and every user loaded 61 KB of it on every
 * start (review 12#1, eCzIJd9X).
 *
 * The start's scripts are preload.ts's `startFiles` (the entries, the root layout and page, MainApp
 * and what they import). Mermaid (~1.5 MB gz, loaded with `import()` where a diagram is drawn, and
 * cached by the service worker after its install, dev/later-files.ts) must not be among them
 * either. Lab code is told by its string literals found in no other source file.
 *
 *   node dev/start-check.ts [out dir]   (default: WEB_OUT or build; package.json's `build` runs it)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MERMAID } from './later-files.ts';
import { built, startFiles, type Chunk } from './preload.ts';

/** Sources whose code no start needs */
const LAB = ['src/lib/motion-lab', 'src/lib/components/dev', 'src/routes/dev'];
/** …but these, which it does */
const ALLOWED = ['src/lib/motion-lab/stage-env.ts'];
/** Whose `import()`s are the app's later parts */
const PART_OWNERS = [
  'src/lib/components/app/MainApp.svelte',
  'src/lib/components/app/MainPane.svelte',
];
/**
 * The page's too: the screens before the app (a first visit, signing in, the passphrase, 6XlCkb0G)
 * and the native starts. But MainApp, which it imports while the start waits for its data
 * (every start's, dev/preload.ts).
 */
export const PAGE = 'src/routes/[...path]/+page.svelte';
const PRELOADED = ['src/lib/components/app/MainApp.svelte'];

/** The later parts (their manifest keys) whose script is among the start's */
export function partsInStart(
  manifest: Record<string, Chunk>,
  start: string[],
  nodeOf: (key: string) => string = () => '',
): string[] {
  const files = new Set(start);
  const owners = [...PART_OWNERS, ...Object.keys(manifest).filter((k) => nodeOf(k).includes(PAGE))];
  return owners
    .flatMap((o) => manifest[o]?.dynamicImports ?? [])
    .filter((k) => !PRELOADED.includes(k) && files.has(manifest[k]?.file ?? ''));
}

/** Mermaid's chunks (their manifest keys) whose script is among the start's */
export function mermaidInStart(manifest: Record<string, Chunk>, start: string[]): string[] {
  const files = new Set(start);
  return Object.keys(manifest).filter((k) => MERMAID.test(k) && files.has(manifest[k]!.file));
}

/** Shorter strings may well be in the app's own code too */
const MIN = 16;

/**
 * Quoted strings of a source file, long enough and without escapes or interpolation, with a space:
 * a scenario's title, not an attribute's value a library may use too (`non-scaling-stroke`)
 */
export function literals(source: string): string[] {
  const found = new Set<string>();
  for (const [, , text] of source.matchAll(/(['"`])((?:(?!\1)[^\\\n$])+)\1/g))
    if (text!.length >= MIN && /[a-z]/i.test(text!) && text!.includes(' ')) found.add(text!);
  return [...found];
}

/** The lab's literals that no other source holds, by the file they're from */
export function labMarkers(lab: Map<string, string>, others: string): Map<string, string> {
  const markers = new Map<string, string>();
  for (const [file, source] of lab)
    for (const text of literals(source)) if (!others.includes(text)) markers.set(text, file);
  return markers;
}

/** The lab's markers that are in the start's scripts: [script, marker, its source] */
export function labInStart(
  scripts: Map<string, string>,
  markers: Map<string, string>,
): [string, string, string][] {
  const hits: [string, string, string][] = [];
  for (const [script, code] of scripts)
    for (const [text, file] of markers) if (code.includes(text)) hits.push([script, text, file]);
  return hits;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'paraglide' ? [] : sources(path);
    return /\.(ts|js|svelte|json)$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [path] : [];
  });
}

if (import.meta.main) {
  const out = process.argv[2] ?? process.env.WEB_OUT ?? 'build';
  const lab = new Map<string, string>();
  let others = '';
  for (const file of [...sources('src'), ...sources('messages')]) {
    const path = relative('.', file);
    const text = readFileSync(file, 'utf8');
    if (LAB.some((d) => path.startsWith(`${d}/`)) && !ALLOWED.includes(path)) lab.set(path, text);
    else others += `\n${text}`;
  }
  const markers = labMarkers(lab, others);
  const { manifest, nodeOf } = built();
  const { js } = startFiles(manifest, nodeOf);
  const parts = partsInStart(manifest, js, nodeOf);
  if (parts.length) {
    console.error(`start-check: parts meant to load later are in the start's scripts:`);
    for (const k of parts) console.error(`  ${k}`);
    console.error('Something imports them statically: use their part (lib/lazy.svelte.ts).');
    process.exit(1);
  }
  const mermaid = mermaidInStart(manifest, js);
  if (mermaid.length) {
    console.error(`start-check: Mermaid is in the start's scripts:`);
    for (const k of mermaid) console.error(`  ${k}`);
    console.error('Load it with import() where a diagram is drawn (lib/diagram-render.ts).');
    process.exit(1);
  }
  const scripts = new Map(js.map((f) => [f, readFileSync(join(out, f), 'utf8')]));
  const hits = labInStart(scripts, markers);
  if (hits.length) {
    const files = [...new Set(hits.map(([, , file]) => file))];
    console.error(`start-check: the start's scripts hold lab code from ${files.join(', ')}:`);
    for (const [script, text, file] of hits.slice(0, 10))
      console.error(`  ${script}: ${JSON.stringify(text)} (${file})`);
    console.error('Load it with import() where only the lab needs it (hooks.client.ts does).');
    process.exit(1);
  }
  console.log(
    `start-check: no lab code in the start's ${js.length} scripts (${markers.size} markers), ` +
      `no later part or Mermaid in them`,
  );
}
