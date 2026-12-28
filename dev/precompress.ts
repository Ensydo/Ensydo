/**
 * Precompresses the web app's build for the server (VYz4NEkk): next to every text file it writes
 * `<file>.br` and `<file>.gz`, which the server (crates/ensydo-server, static_files.rs) sends to
 * browsers that accept them.
 * The first load is ~4 MB of scripts raw and ~1 MB brotli'd; on a slow connection that's the
 * difference between seconds and a minute. Compressed once at build time, at the highest levels,
 * so the server never compresses a file per request. A file that doesn't get smaller gets none.
 *
 *   node dev/precompress.ts <dir> [--store <store>]   (the Dockerfile runs it on apps/web/build)
 *   node dev/precompress.ts --ahead <store> <file>...
 *
 * `--ahead` compresses single files into a store, named by their contents, and a later run with
 * `--store` takes them from there. The Dockerfile does so with the big files that come out of
 * node_modules as they are (the ONNX runtime's WASM alone takes brotli longer than all the rest
 * on four cores), in a layer that's built again only with the dependencies (xDzlhfj8).
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

/** What compresses: text, scripts, styles, data, SVG, WebAssembly. Not images or fonts (woff2 is brotli'd already). */
export const COMPRESSIBLE = /\.(?:html|js|mjs|css|json|webmanifest|svg|txt|xml|map|wasm)$/i;

/** Where the store keeps the copies of a file with these contents, without `.br` and `.gz`. */
const stored = (store: string, raw: Buffer) =>
  join(store, createHash('sha256').update(raw).digest('hex'));

/** Writes `<to>.br` and `<to>.gz` of `raw`, each only if it's smaller; whether there is one. */
async function compress(raw: Buffer, to: string): Promise<boolean> {
  const [b, g] = await Promise.all([
    br(raw, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
      },
    }),
    gz(raw, { level: constants.Z_BEST_COMPRESSION }),
  ]);
  if (b.length < raw.length) await writeFile(`${to}.br`, b);
  if (g.length < raw.length) await writeFile(`${to}.gz`, g);
  return b.length < raw.length || g.length < raw.length;
}

/** Compresses `files` into `store` for a later `precompress`. */
export async function ahead(store: string, files: string[]): Promise<void> {
  await mkdir(store, { recursive: true });
  await Promise.all(
    files.map(async (file) => {
      const raw = await readFile(file);
      await compress(raw, stored(store, raw));
    }),
  );
}

/** Precompresses every compressible file under `dir`; returns how many got a copy, and how many of them came from `store`. */
export async function precompress(
  dir: string,
  store?: string,
): Promise<{ done: number; taken: number }> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile() && COMPRESSIBLE.test(e.name))
    .map((e) => join(e.parentPath, e.name));
  // The biggest first: one of them started last would run on alone, on one core.
  const sizes = new Map(
    await Promise.all(files.map(async (f) => [f, (await stat(f)).size] as const)),
  );
  files.sort((a, b) => sizes.get(b)! - sizes.get(a)!);
  const has = new Set(store ? await readdir(store) : []);
  let done = 0;
  let taken = 0;
  // zlib's async calls run on libuv's thread pool (4 threads): a few at a time keeps them busy.
  const queue = [...files];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const raw = await readFile(file);
        if (store) {
          const from = stored('', raw);
          const copies = ['.br', '.gz'].filter((ext) => has.has(from + ext));
          for (const ext of copies) await copyFile(join(store, from + ext), file + ext);
          if (copies.length) {
            done++;
            taken++;
            continue;
          }
        }
        if (await compress(raw, file)) done++;
      }
    }),
  );
  return { done, taken };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { store: { type: 'string' }, ahead: { type: 'string' } },
    allowPositionals: true,
  });
  const t = performance.now();
  const ms = () => `${Math.round(performance.now() - t)} ms`;
  if (values.ahead) {
    await ahead(values.ahead, positionals);
    console.log(`compressed ${positionals.length} files ahead (${ms()})`);
  } else {
    const [dir] = positionals;
    if (!dir) throw new Error('usage: node precompress.ts <dir> [--store <store>]');
    const { done, taken } = await precompress(dir, values.store);
    console.log(`precompressed ${done} files in ${dir}, ${taken} of them ahead (${ms()})`);
  }
}
