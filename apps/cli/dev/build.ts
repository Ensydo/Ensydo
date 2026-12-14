/**
 * Builds the CLI into one file for Node 24 (dist/ensydo.mjs), with packages/core and
 * packages/client bundled, and the Rust kernel for `ensydo data-check` embedded when
 * `crates/dev/cli-kernel.sh` has built it: appended in a comment, read and unpacked only when
 * data-check runs (src/kernel-embedded.ts). Without it, data-check says the build has none.
 *
 *   node dev/build.ts                         (pnpm --filter @ensydo/cli build)
 *   ENSYDO_CLI_KERNEL=required node dev/build.ts   (the release: fails without the kernel)
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
import { build, type Plugin } from 'esbuild';
import { KERNEL_MARK } from '../src/kernel-embedded.ts';

const root = new URL('..', import.meta.url);
const kernelDir = new URL('../../crates/target/cli-kernel/', root);
const wasmFile = new URL('ensydo_wasm_bg.wasm', kernelDir);
const glueFile = new URL('ensydo_wasm.js', kernelDir);

const haveKernel = existsSync(wasmFile) && existsSync(glueFile);
if (!haveKernel && process.env.ENSYDO_CLI_KERNEL === 'required') {
  console.error('No Rust kernel to embed: run crates/dev/cli-kernel.sh first');
  process.exit(1);
}

/**
 * Replaces src/kernel-pkg.ts (which reads crates/target) with a loader for the kernel this build
 * appends to the bundle (below), or none.
 */
const embedKernel: Plugin = {
  name: 'embed-kernel',
  setup(b) {
    b.onResolve({ filter: /^\.\/kernel-pkg$/ }, () => ({
      path: 'kernel-pkg',
      namespace: 'kernel',
    }));
    b.onLoad({ filter: /.*/, namespace: 'kernel' }, () => ({
      resolveDir: new URL('src/', root).pathname,
      contents: haveKernel
        ? `export { loadKernelPackage } from './kernel-embedded';`
        : 'export async function loadKernelPackage() { return null; }',
    }));
  },
};

const outfile = new URL('dist/ensydo.mjs', root);
await build({
  entryPoints: [new URL('src/main.ts', root).pathname],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: outfile.pathname,
  banner: { js: '#!/usr/bin/env node' },
  plugins: [embedKernel],
  logLevel: 'warning',
});
// The kernel goes after the code, in a comment: what every command parses is a comment's worth of
// scanning, not 400 KB of glue and a 2 MB string. Its glue and WASM brotli-compressed, as base64
// (no `*/` in it); kernel-embedded.ts reads them back from this file.
if (haveKernel) {
  const pack = (bytes: Uint8Array) =>
    brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).toString(
      'base64',
    );
  appendFileSync(
    outfile,
    `\n/*${KERNEL_MARK}${pack(readFileSync(glueFile))}:${pack(readFileSync(wasmFile))}*/\n`,
  );
}
console.log(`built dist/ensydo.mjs (${haveKernel ? 'with' : 'without'} the Rust kernel)`);
