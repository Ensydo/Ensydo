import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { execSync } from 'node:child_process';
import { defineConfig, type PluginOption } from 'vite';
import { excalidrawAssets } from './dev/excalidraw-assets.js';
import { licenses } from './dev/licenses.js';
import { noGzAssets } from './dev/no-gz-assets.js';
import { sitesPreprocess } from './dev/sites.js';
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
 * ENSYDO_CORE=rust: the core's exports from the Rust kernel where they're ported, through the WASM
 * shim (crates/AGENTS.md, "The WASM shim"; nwRrWGTQ), in the app and its workers. For CI's e2e on
 * the kernel (ci.yml `rust-web`) and by hand; needs the shim's WASM built first
 * (crates/ensydo-wasm/shim/build.sh). Unset, the core is the TS and the build is as before.
 */
async function rustCore() {
  const core = process.env.ENSYDO_CORE;
  if (!core) return [];
  if (core !== 'rust') throw new Error(`ENSYDO_CORE=${core}: only "rust" is known`);
  // A computed URL, so bundling this config doesn't look for crates/: the image's build copies
  // only the apps and packages (Dockerfile).
  const plugin = new URL('../../crates/ensydo-wasm/shim/plugin.ts', import.meta.url).href;
  // Typed here, not by its import: the web's type check doesn't take in the shim (its own config).
  const { shim } = (await import(/* @vite-ignore */ plugin)) as {
    shim(options: { app: boolean }): PluginOption;
  };
  return [shim({ app: true })];
}
const rustPlugins = await rustCore();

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
    ...rustPlugins,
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
    // Excalidraw's fonts from us, not a CDN (XHNK3oSe).
    excalidrawAssets(),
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
  ...(rustPlugins.length
    ? { worker: { format: 'es' as const, plugins: () => [rustCore(), oneWasm()] } }
    : {}),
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
          groups: [{ name: 'icons', test: /@lucide[\\/]svelte[\\/]dist[\\/]icons[\\/]/ }],
        },
      },
    },
  },
  // Dev runs on Vite's usual port 5173 on every interface (`WEB_PORT` moves it); preview on the
  // same port, so the API's ENSYDO_APP_URL (apps/server/.env.development) fits both.
  // The HMR client uses the page's own host and port.
  server: devServer,
  // `vite preview` serves the production build (with the service worker) the same way.
  preview: devServer,
});
