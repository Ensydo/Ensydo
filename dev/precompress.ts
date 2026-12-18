/**
 * Precompresses the web app's build for the server (VYz4NEkk): next to every text file it writes
 * `<file>.br` and `<file>.gz`, which the server (crates/ensydo-server, static_files.rs) sends to
 * browsers that accept them.
 * The first load is ~4 MB of scripts raw and ~1 MB brotli'd; on a slow connection that's the
 * difference between seconds and a minute. Compressed once at build time, at the highest levels,
 * so the server never compresses a file per request. A file that doesn't get smaller gets none.
 *
 *   node dev/precompress.ts <dir>   (the Dockerfile runs it on apps/web/build)
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

/** What compresses: text, scripts, styles, data, SVG, WebAssembly. Not images or fonts (woff2 is brotli'd already). */
export const COMPRESSIBLE = /\.(?:html|js|mjs|css|json|webmanifest|svg|txt|xml|map|wasm)$/i;

/** Precompresses every compressible file under `dir`; returns how many files it compressed. */
export async function precompress(dir: string): Promise<number> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile() && COMPRESSIBLE.test(e.name))
    .map((e) => join(e.parentPath, e.name));
  let done = 0;
  // zlib's async calls run on libuv's thread pool (4 threads): a few at a time keeps them busy.
  const queue = [...files];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const raw = await readFile(file);
        const [b, g] = await Promise.all([
          br(raw, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
              [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
            },
          }),
          gz(raw, { level: constants.Z_BEST_COMPRESSION }),
        ]);
        if (b.length < raw.length) await writeFile(`${file}.br`, b);
        if (g.length < raw.length) await writeFile(`${file}.gz`, g);
        if (b.length < raw.length || g.length < raw.length) done++;
      }
    }),
  );
  return done;
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node precompress.ts <dir>');
  const t = performance.now();
  const n = await precompress(dir);
  console.log(`precompressed ${n} files in ${dir} (${Math.round(performance.now() - t)} ms)`);
}
