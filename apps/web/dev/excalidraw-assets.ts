import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Excalidraw's fonts, served by us at /excalidraw/fonts/… (XHNK3oSe): its default is a CDN
 * (esm.sh), which breaks offline and tells a third party who draws. The page sets
 * `window.EXCALIDRAW_ASSET_PATH = '/excalidraw/'`. Excalidraw adds esm.sh after our path for every
 * font as a fallback: cut out below, so a missing font stays missing instead of asking esm.sh.
 * Xiaolai (CJK, 13 MB in 209 files) is left out: Chinese/Japanese text falls back to a system font.
 * The service worker caches them after it installed, with the editor's chunks (dev/later-files.ts).
 */
const ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../node_modules/@excalidraw/excalidraw/dist/prod/fonts',
);
const SKIP = new Set(['Xiaolai']);
/** In Excalidraw's font loader (0.18.1, dev and prod builds): the CDN's URL added last */
const FALLBACK = /\w+\.push\(new URL\(\w+,\s*\w+\.ASSETS_FALLBACK_URL\)\)/;

function files(dir = ROOT): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

export function excalidrawAssets(): Plugin {
  return {
    name: 'excalidraw-assets',
    transform: {
      filter: { id: /@excalidraw[\\/]excalidraw[\\/]dist[\\/].*\.js$/ },
      handler(code) {
        if (!code.includes('ASSETS_FALLBACK_URL)')) return null;
        if (!FALLBACK.test(code))
          this.error('excalidraw-assets: the CDN fallback moved, update FALLBACK');
        return { code: code.replace(FALLBACK, 'void 0'), map: null };
      },
    },
    configureServer(server) {
      server.middlewares.use('/excalidraw/fonts/', (req, res, next) => {
        const path = join(ROOT, decodeURIComponent((req.url ?? '').split('?')[0] ?? ''));
        if (!path.startsWith(ROOT + '/') || SKIP.has(relative(ROOT, path).split('/')[0] ?? ''))
          return next();
        try {
          res.setHeader('Content-Type', 'font/woff2');
          res.end(readFileSync(path));
        } catch {
          next();
        }
      });
    },
    generateBundle() {
      // Only into the client build (SvelteKit also builds a server bundle).
      if (this.environment?.name && this.environment.name !== 'client') return;
      for (const path of files())
        this.emitFile({
          type: 'asset',
          fileName: `excalidraw/fonts/${relative(ROOT, path)}`,
          source: readFileSync(path),
        });
    },
  };
}
