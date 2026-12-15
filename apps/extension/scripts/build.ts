/**
 * Builds the browser extension into apps/extension/dist (load it unpacked) and
 * apps/extension/ensydo-extension.zip, and the same for Firefox into dist-firefox and
 * ensydo-extension-firefox.zip (its manifest differs). Like the Android app, it's the web app's build plus a thin
 * shell: see apps/extension/README.md.
 *
 *   pnpm --filter @ensydo/extension build            # https://app.ensydo.com
 *   ENSYDO_DEFAULT_SERVER=https://… pnpm --filter @ensydo/extension build
 *   pnpm --filter @ensydo/extension build --no-web   # repackage the last web build only
 */
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { kernelProblem } from '../../../crates/ensydo-wasm/shim/kernel-check';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, '../web');
const webOut = join(root, 'build/web');
const dist = join(root, 'dist');
const distFirefox = join(root, 'dist-firefox');
const server = (process.env.ENSYDO_DEFAULT_SERVER ?? 'https://app.ensydo.com').replace(/\/+$/, '');

const shimWasm = join(root, '../../crates/target/shim-pkg/ensydo_wasm_bg.wasm');

if (!process.argv.includes('--no-web')) {
  // The web app on the Rust kernel (crates/AGENTS.md, "The WASM shim"), as the server's image has it.
  if (!existsSync(shimWasm))
    throw new Error('No Rust kernel to build on: run crates/ensydo-wasm/shim/build.sh --app first');
  execSync('pnpm build', {
    cwd: web,
    stdio: 'inherit',
    // Browsers refuse files starting with "_" in an extension (SvelteKit's _app).
    env: {
      ...process.env,
      VITE_DEFAULT_SERVER: server,
      KIT_APP_DIR: 'app',
      WEB_OUT: webOut,
      ENSYDO_CORE: 'rust',
    },
  });
}
const notRust = kernelProblem(webOut);
if (notRust) throw new Error(notRust);

rmSync(dist, { recursive: true, force: true });
cpSync(webOut, dist, { recursive: true });
// The web app's own service worker and PWA manifest: the extension has its own.
for (const f of ['service-worker.js', 'manifest.webmanifest', 'index.html'])
  rmSync(join(dist, f), { force: true });

// Extension pages may only run scripts from files (Manifest V3's CSP): the page's inline scripts
// (the theme, SvelteKit's start) become files, in place, so they run in the same order.
mkdirSync(join(dist, 'boot'));
const html = readFileSync(join(webOut, 'index.html'), 'utf8')
  .replace(/<link rel="manifest"[^>]*>\s*/, '')
  .replace(/<script>([\s\S]*?)<\/script>/g, (_, code: string) => {
    const name = `boot/${createHash('sha256').update(code).digest('hex').slice(0, 12)}.js`;
    writeFileSync(join(dist, name), code);
    return `<script src="/${name}"></script>`;
  });
if (/<script>/.test(html)) throw new Error('An inline script is left in index.html');

// One page per entry point, each at its route: the app (to log in and unlock), the popup and the
// background page. The route is set before anything else runs; a reload of the app on another
// path finds no file, which is fine for the few times it's open.
const pages = { app: '/', popup: '/popup', background: '/background' };
for (const [page, route] of Object.entries(pages)) {
  const script = `boot/route-${page}.js`;
  writeFileSync(
    join(dist, script),
    `history.replaceState(null, '', ${JSON.stringify(route)} + location.search);\n`,
  );
  writeFileSync(
    join(dist, `${page}.html`),
    html.replace('<meta charset="utf-8" />', `$&\n    <script src="/${script}"></script>`),
  );
}

const target = ['chrome120', 'firefox128'];
await build({
  entryPoints: [join(root, 'src/sw.ts')],
  bundle: true,
  format: 'esm',
  target,
  outfile: join(dist, 'sw.js'),
  logLevel: 'warning',
});
// Injected into the page being saved: a classic script.
await build({
  entryPoints: [join(root, 'src/clip.ts')],
  bundle: true,
  format: 'iife',
  target,
  minify: true,
  legalComments: 'none',
  outfile: join(dist, 'clip.js'),
  logLevel: 'warning',
});

// Its own icons, the bare cube (assets/targets.ts, written by `pnpm assets`).
cpSync(join(root, 'icons'), join(dist, 'icons'), { recursive: true });

// clip.js bundles these (the app's own libraries are listed in it: Settings → About).
mkdirSync(join(dist, 'licenses'));
for (const [name, file] of [
  ['readability', 'node_modules/@mozilla/readability/LICENSE.md'],
  ['turndown', 'node_modules/turndown/LICENSE'],
] as const)
  cpSync(join(root, file), join(dist, 'licenses', `${name}.txt`));

/** The web release it's built from, as Chrome wants it: 0.212.0 plus commits since (0.212.0.3) */
function version(): string {
  try {
    const d = execSync("git describe --tags --match 'v[0-9]*'", { cwd: root }).toString().trim();
    const m = /^v(\d+\.\d+\.\d+)(?:-(\d+)-g[0-9a-f]+)?$/.exec(d);
    if (m) return `${m[1]}.${m[2] ?? 0}`;
  } catch {
    // no tags (a shallow clone)
  }
  return '0.0.0';
}

const icon = (size: number) => `icons/icon-${size}.png`;
const manifest = {
  manifest_version: 3,
  name: 'Ensydo',
  description: "Saves the page you're on as a task, and shows what's due today.",
  version: version(),
  // chrome.offscreen (109+), and esbuild builds for chrome120.
  minimum_chrome_version: '120',
  icons: { 16: icon(16), 32: icon(32), 48: icon(48), 128: icon(128) },
  action: {
    default_popup: 'popup.html',
    default_title: 'Save to Ensydo',
    default_icon: { 16: icon(16), 32: icon(32) },
  },
  background: { service_worker: 'sw.js', type: 'module' },
  // activeTab: the page's title and address when the popup opens or from the context menu;
  // scripting: the text selected on it.
  permissions: ['storage', 'offscreen', 'contextMenus', 'activeTab', 'scripting', 'alarms'],
  // Without the port: Firefox's patterns take none (a test server's), and match any port then.
  host_permissions: [`${new URL(server).protocol}//${new URL(server).hostname}/*`],
  // Another server, chosen on the login screen: asked for then.
  optional_host_permissions: ['https://*/*', 'http://*/*'],
  commands: { _execute_action: { suggested_key: { default: 'Alt+Shift+S' } } },
  content_security_policy: {
    // libsodium is WebAssembly.
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  },
};
writeFileSync(join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// Firefox: a background script in a page of its own (no service workers or offscreen documents
// there: sw.ts runs the background page in an iframe), and an add-on ID, which signing and
// chrome.storage need.
rmSync(distFirefox, { recursive: true, force: true });
cpSync(dist, distFirefox, { recursive: true });
const { minimum_chrome_version: _, ...shared } = manifest;
const firefox = {
  ...shared,
  background: { scripts: ['sw.js'], type: 'module' },
  permissions: manifest.permissions.filter((p) => p !== 'offscreen'),
  browser_specific_settings: {
    gecko: {
      id: 'extension@ensydo.com',
      // optional_host_permissions, scripting's results, MV3 host permissions granted on install
      strict_min_version: '128.0',
      // What leaves the browser, encrypted or not (Mozilla's categories have no exception for
      // either): saved pages' text and address, the login. No diagnostics: the extension sends
      // none (apps/web/src/lib/telemetry.ts). store/privacy.md explains each.
      data_collection_permissions: {
        required: [
          'websiteContent',
          'browsingActivity',
          'personallyIdentifyingInfo',
          'authenticationInfo',
        ],
      },
    },
  },
};
writeFileSync(join(distFirefox, 'manifest.json'), JSON.stringify(firefox, null, 2) + '\n');

for (const [dir, name] of [
  [dist, 'ensydo-extension.zip'],
  [distFirefox, 'ensydo-extension-firefox.zip'],
] as const) {
  const zip = join(root, name);
  rmSync(zip, { force: true });
  execFileSync('python3', ['-m', 'zipfile', '-c', zip, ...readdirSync(dir)], { cwd: dir });
  console.log(`${dir}\n${zip}`);
}
console.log(`version ${manifest.version}, server ${server}`);
