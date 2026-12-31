import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { defineConfig, type PluginOption } from 'vite';
import { excalidrawAssets } from './dev/excalidraw-assets.js';
import { licenses } from './dev/licenses.js';
import { lostStyles } from './dev/lost-styles.js';
import { noGzAssets } from './dev/no-gz-assets.js';
import { sitesPreprocess } from './dev/sites.js';
import { staticIcons } from './dev/static-icons.js';
import { wholePixels } from './src/lib/whole-pixels.js';

/** The commit this build is from, shown in the app: from the Docker build, else from git. */
function version(): string {
  const v = process.env.VERSION;
  // A release's version (0.142.0) as it is, a commit shortened.
  if (v && v !== 'dev') return /^[0-9a-f]{40}$/.test(v) ? v.slice(0, 7) : v;
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

/**
 * The release the Android app's web content is from (release.yml's `android` job: `git describe`
 * of its commit, 0.142.0 or 0.142.0+3 for 3 commits after it); '' elsewhere.
 */
function tag(): string {
  const d = process.env.WEB_TAG?.match(/^v?(\d+\.\d+\.\d+)(?:-(\d+)-g[0-9a-f]+)?$/);
  return d ? d[1] + (d[2] ? `+${d[2]}` : '') : '';
}

/**
 * The app runs on the Rust kernel (docs/decisions/2026-12-21-no-typescript-core.md): its
 * @ensydo/kernel entry points take the package's browser loader (`runtime-browser.ts`), which
 * loads ensydo-wasm's WASM before any of them runs, in the app and its workers. The WASM is
 * crates/ensydo-wasm/shim/build.sh's (`--app`): built here when the checkout has none and can
 * (`pnpm dev`), else CI's `kernel` job's or the Dockerfile's.
 */
const kernelGlue = new URL('../../crates/target/shim-pkg/ensydo_wasm.js', import.meta.url);
const kernelBuild = new URL('../../crates/ensydo-wasm/shim/build.sh', import.meta.url);
/** Builds the kernel's WASM when the checkout has none, once a build or `vite dev` starts. */
const kernel = (): PluginOption => ({
  name: 'ensydo-kernel-build',
  // (`vite dev` serves only what's allowed, and SvelteKit's list is the app's own folders: the
  // kernel's WASM, outside them, came back 403 and the app never started)
  config: () => ({ server: { fs: { allow: [new URL('.', kernelGlue).pathname] } } }),
  buildStart() {
    if (existsSync(kernelGlue)) return;
    if (!existsSync(kernelBuild))
      throw new Error(
        `No kernel build at ${kernelGlue.pathname} (crates/ensydo-wasm/shim/build.sh --app)`,
      );
    execFileSync(kernelBuild.pathname, ['--app'], { stdio: 'inherit' });
  },
});

/**
 * The service worker's entry points load the kernel in the background (`runtime-sw.ts`): a service
 * worker may not have the app loader's top-level await (it would never start).
 */
const workerOnKernel = (): PluginOption => ({
  name: 'ensydo-kernel-service-worker',
  enforce: 'pre',
  applyToEnvironment: (env) => env.name === 'serviceWorker',
  resolveId(source, importer) {
    if (source === '#runtime' && importer?.split('?')[0]!.includes('/packages/kernel/src/'))
      return new URL('../../packages/kernel/src/runtime-sw.ts', import.meta.url).pathname;
  },
});

/**
 * The workers' bundles name the WASM as the app's does (Kit: `<appDir>/immutable/assets/
 * [name].[hash]`, not `workers/assets/[name]-[hash]`), so the same bytes get the same URL and the
 * browser downloads them once for the main thread and every worker.
 */
const oneWasm = (): PluginOption => ({
  name: 'ensydo-one-wasm',
  outputOptions(output) {
    const names = output.assetFileNames;
    if (typeof names !== 'string' || !names.includes('/workers/assets/')) return;
    const app = names.replace('/workers/assets/[name]-[hash]', '/assets/[name].[hash]');
    output.assetFileNames = (asset) => (asset.names.includes('ensydo_wasm_bg.wasm') ? app : names);
  },
});

const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:8787';

const devServer = {
  host: '0.0.0.0',
  port: Number(process.env.WEB_PORT ?? 5173),
  strictPort: true,
  allowedHosts: ['app.ensydo.com'],
  proxy: {
    '/api': { target: apiTarget },
  },
};

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version()), __APP_TAG__: JSON.stringify(tag()) },
  plugins: [
    kernel(),
    workerOnKernel(),
    // English and German; the language follows the browser unless chosen in Settings.
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/lib/paraglide',
      // The locale is resolved in src/lib/i18n.ts.
      strategy: ['baseLocale'],
      // Real files, like the `i18n` script writes for svelte-check and vitest (paraglide 3's
      // plugin defaults to virtual modules).
      outputStructure: 'message-modules',
    }),
    tailwindcss(),
    // Tailwind's spacing in whole pixels at every text size (src/lib/whole-pixels.ts). Right after
    // Tailwind's own (also `pre`), so on its output before Vite's CSS handling.
    {
      name: 'whole-pixels',
      enforce: 'pre',
      transform: {
        filter: { id: [/\.css(?:\?.*)?$/, /&lang\.css/] },
        handler: (code) => ({ code: wholePixels(code), map: null }),
      },
    },
    // /licenses.json: the open-source packages it's made of (Settings → About).
    licenses(),
    // OCR's models not named ….gz: the Android build unpacks those (F0gbKIcd).
    noGzAssets(),
    // A stylesheet that didn't come is asked for again (xDzlhfj8).
    lostStyles(),
    // Excalidraw's fonts from us, not a CDN (XHNK3oSe).
    excalidrawAssets(),
    // Lucide's icons as plain markup: a list's rows build faster (TvcCSzE8).
    staticIcons(),
    sveltekit({
      // The coverage build (SOURCEMAP=1) only: every element tagged with its place in the source,
      // for the coverage map's element sites (dev/sites.ts, iycdHf3G).
      ...(process.env.SOURCEMAP === '1'
        ? { preprocess: sitesPreprocess(import.meta.dirname) }
        : {}),
      compilerOptions: {
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
      },
      adapter: adapter({
        fallback: 'index.html',
        // The browser extension's build goes elsewhere, next to the web app's.
        ...(process.env.WEB_OUT ? { pages: process.env.WEB_OUT, assets: process.env.WEB_OUT } : {}),
      }),
      // The browser extension's build (apps/extension): browsers refuse files starting with "_".
      ...(process.env.KIT_APP_DIR ? { appDir: process.env.KIT_APP_DIR } : {}),
      // Registered in +layout.svelte, on the web only: the Android app has its files bundled.
      serviceWorker: { register: false },
    }),
  ],
  // The workers' bundles take the same core (kdf, open, calendar, the meaning index).
  worker: { format: 'es' as const, plugins: () => [oneWasm()] },
  // The browsers Tailwind 4 needs anyway. With Vite's older default (Firefox before :has()),
  // lightningcss wrapped every selector list holding a :has() in :is(), which Chrome tries on
  // every element it restyles (A1iihzSy).
  build: {
    cssTarget: ['chrome111', 'edge111', 'safari16.4', 'firefox128'],
    // SOURCEMAP=1: maps next to the scripts, for the e2e coverage run only (e2e/coverage.ts).
    sourcemap: process.env.SOURCEMAP === '1',
    // MINIFY=0: names kept, for profiles that name our functions (the first-frame survey, vqIA5OV6).
    ...(process.env.MINIFY === '0' ? { minify: false } : {}),
    rolldownOptions: {
      output: {
        // With the later parts split off (lib/lazy.svelte.ts), every icon became a file of its
        // own and the start ~230 files, each ~30 ms from the Android app's APK: one for them all.
        codeSplitting: {
          groups: [
            // (Not those only a shopping list's groups have: they come with it, lib/shopping-part.ts.)
            {
              name: 'icons',
              test: /@lucide[\\/]svelte[\\/]dist[\\/]icons[\\/](?!(bath|beef|carrot|cookie|cooking-pot|croissant|cup-soda|milk|paw-print|refrigerator|snowflake|spray-can|wheat)\.)/,
            },
            // Likewise the small controls every start draws, a few hundred bytes each.
            {
              name: 'controls',
              test: /components[\\/]ui[\\/]((add-button|bubble-button|button|checkbox|chip|color-swatch|file-button|heading-button|icon-tile|inline-field|input|input-group|kbd|media-button|panel-button|row-button|row-icon-button|scrim|search-button|search-well|segment|separator|text-button|textarea|tool-segment|touch-row|undo-button)[\\/]|calendar-button[\\/]calendar-layer-button|sidebar[\\/]sidebar-(account-button|icon-button|menu-hint|fold-button|group-button)\.svelte)/,
            },
          ],
        },
      },
    },
  },
  // Dev runs on Vite's usual port 5173 on every interface (`WEB_PORT` moves it); preview on the
  // same port, so the API's ENSYDO_APP_URL (crates/ensydo-server/.env.development) fits both.
  // The HMR client uses the page's own host and port.
  server: devServer,
  // `vite preview` serves the production build (with the service worker) the same way.
  preview: devServer,
});
