/**
 * Builds the desktop app into apps/desktop/dist: the web app's build (dist/web) plus the Electron
 * main process and preload script. `pnpm start` runs it. Packaging (Flatpak, the Windows
 * installer) builds on this.
 *
 *   pnpm --filter @ensydo/desktop build            # https://app.ensydo.com suggested on login
 *   ENSYDO_DEFAULT_SERVER=https://… pnpm --filter @ensydo/desktop build
 *   pnpm --filter @ensydo/desktop build --no-web   # rebuild only main/preload, keep the last web build
 */
import { execSync } from 'node:child_process';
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
import { untypedExtensions } from '../src/serve';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, '../web');
const webOut = join(root, 'build/web');
const dist = join(root, 'dist');
const server = (process.env.ENSYDO_DEFAULT_SERVER ?? 'https://app.ensydo.com').replace(/\/+$/, '');

const shimWasm = join(root, '../../crates/target/shim-pkg/ensydo_wasm_bg.wasm');
// The web app on the Rust kernel (crates/AGENTS.md, "The WASM shim"), as the server's image has it.
// ENSYDO_CORE=ts only for the offline Flatpak from source (flatpak/com.ensydo.app.source.yml),
// which has no Rust toolchain yet: no release ships it.
const tsCore = process.env.ENSYDO_CORE === 'ts';

if (!process.argv.includes('--no-web')) {
  if (!tsCore && !existsSync(shimWasm))
    throw new Error('No Rust kernel to build on: run crates/ensydo-wasm/shim/build.sh --app first');
  const { ENSYDO_CORE: _, ...rest } = process.env;
  execSync('pnpm build', {
    cwd: web,
    stdio: 'inherit',
    env: {
      ...rest,
      VITE_DEFAULT_SERVER: server,
      WEB_OUT: webOut,
      ...(tsCore ? {} : { ENSYDO_CORE: 'rust' }),
    },
  });
}
if (!existsSync(join(webOut, 'index.html'))) throw new Error(`No web build in ${webOut}`);
const notRust = tsCore ? null : kernelProblem(webOut);
if (notRust) throw new Error(notRust);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
cpSync(webOut, join(dist, 'web'), { recursive: true });
// The web app's own service worker (never registered in a bundled app): the app updates as a whole.
rmSync(join(dist, 'web', 'service-worker.js'), { force: true });
// The local database's version: a start with another one copies the data first (src/backups.ts).
const dbVersion = /export const DB_VERSION = (\d+);/.exec(
  readFileSync(join(web, 'src/lib/storage.ts'), 'utf8'),
)?.[1];
if (!dbVersion) throw new Error('No DB_VERSION in apps/web/src/lib/storage.ts');
writeFileSync(join(dist, 'web', 'db-version'), dbVersion);
// The app serves each file with a type by its extension (src/serve.ts) and nosniff: a new kind of
// file would come as octet-stream, which no script, style or image may be.
const untyped = untypedExtensions(
  readdirSync(join(dist, 'web'), { recursive: true, encoding: 'utf8' }),
);
if (untyped.length)
  throw new Error(`No content type in src/serve.ts for ${untyped.join(', ')} (TYPES or UNTYPED)`);

for (const name of ['main', 'preload']) {
  await build({
    entryPoints: [join(root, `src/${name}.ts`)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    // The web app's desktop-only styles, as text the preload injects (src/preload.ts)
    loader: { '.css': 'text' },
    outfile: join(dist, `${name}.cjs`),
    logLevel: 'warning',
  });
}
console.log(`Built ${dist} (default server ${server})`);
