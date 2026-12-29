/**
 * Builds the CLI into one file for Node 24 (dist/ensydo.mjs), with packages/kernel and
 * packages/client bundled, and the Rust kernel (`crates/ensydo-wasm/shim/build.sh --app` builds it) embedded:
 * appended in a comment, read and unpacked at start (src/kernel-embedded.ts).
 *
 *   node dev/build.ts                         (pnpm --filter @ensydo/cli build)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import { KERNEL_MARK, packKernel } from '../src/kernel-embedded.ts';

const root = new URL('..', import.meta.url);
const kernelDir = new URL('../../crates/target/shim-pkg/', root);
const wasmFile = new URL('ensydo_wasm_bg.wasm', kernelDir);
const glueFile = new URL('ensydo_wasm.js', kernelDir);

if (!existsSync(wasmFile) || !existsSync(glueFile)) {
  console.error('No Rust kernel to embed: run crates/ensydo-wasm/shim/build.sh --app first');
  process.exit(1);
}

/**
 * Replaces @ensydo/kernel's loader (packages/kernel/src/load.ts, which reads crates/target; the
 * CLI's kernel-pkg.ts and the kernel's entry points both import it) with a loader for the kernel
 * this build appends to the bundle (below).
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
      contents: `export { loadKernelPackage } from './kernel-embedded';`,
    }));
  },
};

/**
 * Bundles `entry` as dist/<name>.mjs, written beside it and renamed at the end, so it's never
 * half-written.
 */
async function bundle(entry: string, name: string, quality: number) {
  const outfile = new URL(`dist/${name}.mjs`, root);
  const tmpfile = fileURLToPath(new URL(`dist/.${name}.mjs.${process.pid}.tmp`, root));
  mkdirSync(new URL('dist/', root), { recursive: true });
  await build({
    entryPoints: [fileURLToPath(new URL(entry, root))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    outfile: tmpfile,
    banner: { js: '#!/usr/bin/env node' },
    plugins: [embedKernel],
    // dev/demo.ts takes the demo's data from apps/web, whose packages needn't be installed.
    nodePaths: [fileURLToPath(new URL('node_modules', root))],
    logLevel: 'warning',
  });
  // The kernel goes after the code, in a comment: what every command parses is a comment's worth of
  // scanning, not 400 KB of glue and a 2 MB string. Its glue and WASM brotli-compressed, as base64
  // (no `*/` in it); kernel-embedded.ts reads them back from this file.
  appendFileSync(
    tmpfile,
    `\n/*${KERNEL_MARK}${packKernel(readFileSync(glueFile), readFileSync(wasmFile), quality)}*/\n`,
  );
  renameSync(tmpfile, outfile);
  console.log(`built dist/${name}.mjs (on the Rust kernel)`);
}

// `--quick` (the tests' build): quality 4, ~1 s instead of ~20 for brotli's best, which only the
// release's file needs. `--seed`: dev/seed.ts, dev/demo.ts and dev/listed.ts too, for the native apps'
// inspections, whose machine has Node but no packages.
await bundle('src/main.ts', 'ensydo', process.argv.includes('--quick') ? 4 : 11);
if (process.argv.includes('--seed')) {
  await bundle('dev/seed.ts', 'seed', 4);
  await bundle('dev/demo.ts', 'demo', 4);
  await bundle('dev/listed.ts', 'listed', 4);
}
