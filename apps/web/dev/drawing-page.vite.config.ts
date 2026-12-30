import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { excalidrawAssets } from './excalidraw-assets.js';

/**
 * The native Android app's drawing page (Dm6amjU1): the web's drawing editor
 * (src/lib/drawing/island.ts) alone on a page, for the app's locked-down WebView (DrawingPage.kt).
 * The app's build runs it into its assets (apps/android/native/app/build.gradle, `DrawingAssets`).
 * The iPhone app shows the same page (apps/ios/scripts/drawing.sh).
 */
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Excalidraw's languages the app speaks; the others' chunks are left out (it falls back to English). */
const LANGS = /[\\/]locales[\\/](en|de-DE)-/;

export default defineConfig({
  root: at('../src/lib/drawing/android'),
  // Not the web app's: only this config decides what the page is.
  envDir: false,
  // The web app's extends one SvelteKit makes, which the APK's build hasn't.
  tsconfig: at('./drawing-page.tsconfig.json'),
  publicDir: false,
  plugins: [
    excalidrawAssets(),
    {
      name: 'drawing-page-languages',
      load: {
        filter: { id: /@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/]locales[\\/]/ },
        handler: (id) => (LANGS.test(id) ? null : 'export default {}'),
      },
    },
  ],
  resolve: {
    alias: {
      '@excalidraw/mermaid-to-excalidraw': at('../src/lib/drawing/android/no-mermaid.ts'),
    },
  },
  build: {
    emptyOutDir: true,
    // No `data:` modules or fonts: every part is a file the WebView's own loader serves.
    assetsInlineLimit: 0,
    modulePreload: false,
    chunkSizeWarningLimit: 4000,
    // What its packages' licenses say, for the iPhone app's list (apps/ios/scripts/licenses.ts).
    license: process.env.DRAWING_LICENSES ? { fileName: 'license.json' } : false,
  },
});
