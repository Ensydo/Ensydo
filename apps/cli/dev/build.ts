/**
 * Builds the CLI into one file for Node 24 (dist/ensydo.mjs), with packages/core and
 * packages/client bundled, and the Rust kernel for `ensydo data-check` embedded when
 * `crates/dev/cli-kernel.sh` has built it: appended in a comment, read and unpacked at start
 * (src/kernel-embedded.ts). With it, the CLI runs on the Rust kernel: the shim
 * (crates/docs/wasm-shim.md) swaps every core export the CLI imports for its port, the real TS where not
 * ported (src/rust-core.ts); data-check keeps the TS core, which it compares the kernel to.
 * Without the kernel, the build is the TS core (a dev convenience) and data-check says it has none.
 *
 *   node dev/build.ts                         (pnpm --filter @ensydo/cli build)
 *   ENSYDO_CLI_KERNEL=required node dev/build.ts   (the release: fails without the kernel)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { build, type Plugin } from 'esbuild';
import { shimEsbuild } from '../../../crates/ensydo-wasm/shim/esbuild.ts';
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
 * Replaces @ensydo/kernel's loader (packages/kernel/src/load.ts, which reads crates/target; the
 * CLI's kernel-pkg.ts and the kernel's entry points both import it) with a loader for the kernel
 * this build appends to the bundle (below), or none.
 */
const embedKernel: Plugin = {
  name: 'embed-kernel',
  setup(b) {
    b.onResolve({ filter: /^@ensydo\/kernel\/load$/ }, () => ({
      path: 'load',
      namespace: 'kernel',
    }));
    b.onResolve({ filter: /^\.\/load$/ }, (args) =>
      /[\\/]packages[\\/]kernel[\\/]src[\\/]/.test(args.importer)
        ? { path: 'load', namespace: 'kernel' }
        : undefined,
    );
    b.onLoad({ filter: /.*/, namespace: 'kernel' }, () => ({
      resolveDir: fileURLToPath(new URL('src/', root)),
      contents: haveKernel
        ? `export { loadKernelPackage } from './kernel-embedded';`
        : 'export async function loadKernelPackage() { return null; }',
    }));
  },
};

// Written beside the bundle and renamed at the end, so dist/ensydo.mjs is never half-written.
const outfile = new URL('dist/ensydo.mjs', root);
const tmpfile = fileURLToPath(new URL(`dist/.ensydo.mjs.${process.pid}.tmp`, root));
mkdirSync(new URL('dist/', root), { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('src/main.ts', root))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: tmpfile,
  banner: { js: '#!/usr/bin/env node' },
  plugins: [
    embedKernel,
    ...(haveKernel
      ? [
          shimEsbuild({
            runtime: fileURLToPath(new URL('src/rust-core.ts', root)),
            keepTs: (importer) => importer.endsWith('/apps/cli/src/data-check.ts'),
          }),
        ]
      : []),
  ],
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
    tmpfile,
    `\n/*${KERNEL_MARK}${pack(readFileSync(glueFile))}:${pack(readFileSync(wasmFile))}*/\n`,
  );
}
renameSync(tmpfile, outfile);
console.log(
  haveKernel
    ? 'built dist/ensydo.mjs (on the Rust kernel)'
    : 'built dist/ensydo.mjs (the TS core: no Rust kernel, run crates/dev/cli-kernel.sh)',
);
