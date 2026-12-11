/**
 * After `vite build`: tells the service worker which files to cache after it installed, not at
 * install: the chunks only Mermaid needs (~1.5 MB gzipped), and those only the drawing editor
 * needs (Excalidraw, React; lib/drawing/island.ts, XHNK3oSe) with its fonts. Diagrams load it with `import()` on
 * first use (lib/diagram-render.ts), so the start never needs it, and a first install must not
 * wait for it. The worker caches them in the background afterwards (service-worker/index.ts), so
 * diagrams still work offline (Wg6OcCgl).
 *
 * Chunk names are hashes, so the worker can't tell Mermaid's by name: the list is written into
 * the built service-worker.js in place of its `'__LATER_FILES__'` placeholder.
 *
 *   node dev/later-files.ts [out dir]   (default: WEB_OUT or build; package.json's `build` runs it)
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { built, type Chunk } from './preload.ts';

/** The manifest keys of Mermaid's own sources (pnpm's `.pnpm/<pkg>/node_modules/` included) */
export const MERMAID =
  /(^|\/)node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(mermaid|@mermaid-js\/[^/]+)\//;

/** The drawing editor's entry (its `import()` is the way in): Excalidraw and React behind it */
export const DRAWING = 'src/lib/drawing/island.ts';

/**
 * The files (scripts and their CSS) of the chunks that only Mermaid or only the drawing editor
 * loads, as the worker sees them
 */
export function laterFiles(manifest: Record<string, Chunk>): string[] {
  const keys = Object.keys(manifest);
  const mermaid = keys.filter((k) => MERMAID.test(k) || k === DRAWING);
  // Renamed or moved: say so, rather than quietly caching everything at install.
  if (!keys.some((k) => MERMAID.test(k)))
    throw new Error('later-files: no Mermaid chunk in the build');
  const isMermaid = new Set(mermaid);
  const walk = (roots: string[], stop: (k: string) => boolean) => {
    const seen = new Set<string>();
    const visit = (k: string) => {
      if (seen.has(k) || !manifest[k] || stop(k)) return;
      seen.add(k);
      for (const i of [...(manifest[k].imports ?? []), ...(manifest[k].dynamicImports ?? [])])
        visit(i);
    };
    roots.forEach(visit);
    return seen;
  };
  const viaMermaid = walk(mermaid, () => false);
  // Everything else's reach: its `import('mermaid')` is the way in, so Mermaid's own keys are
  // not followed, only what the rest of the app shares with them.
  const others = keys.filter((k) => !viaMermaid.has(k));
  const shared = walk(others, (k) => isMermaid.has(k));
  const only = [...viaMermaid].filter((k) => !shared.has(k));
  const chunks = only.map((k) => manifest[k]!);
  const files = new Set(chunks.flatMap((c) => [c.file, ...(c.css ?? [])]));
  return [...files].map((f) => `/${f}`);
}

const PLACEHOLDER = /(['"`])__LATER_FILES__\1/g;

/** The built worker with its placeholder replaced by the list, as a JSON string literal */
export function injectLater(sw: string, files: string[]): string {
  if ((sw.match(PLACEHOLDER) ?? []).length !== 1)
    throw new Error('later-files: the service worker must hold __LATER_FILES__ exactly once');
  const literal = JSON.stringify(JSON.stringify(files));
  return sw.replace(PLACEHOLDER, () => literal);
}

if (import.meta.main) {
  const out = process.argv[2] ?? process.env.WEB_OUT ?? 'build';
  const { manifest } = built();
  if (!manifest[DRAWING]) throw new Error(`later-files: no ${DRAWING} in the build`);
  // The drawing editor's fonts (dev/excalidraw-assets.ts), not in Vite's manifest.
  const fonts = join(out, 'excalidraw/fonts');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) =>
      statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)],
    );
  const files = [...laterFiles(manifest), ...walk(fonts).map((f) => `/${relative(out, f)}`)];
  const kb = files.reduce((n, f) => n + statSync(join(out, f)).size, 0) / 1024;
  const page = join(out, 'service-worker.js');
  writeFileSync(page, injectLater(readFileSync(page, 'utf8'), files));
  console.log(`later-files: ${files.length} files (${Math.round(kb)} KB) precached after install`);
}
