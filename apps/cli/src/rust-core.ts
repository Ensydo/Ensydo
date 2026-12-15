/**
 * The CLI's runtime for the Rust kernel (crates/AGENTS.md, "The WASM shim"): the shim's stand-ins
 * (dev/build.ts, and vitest.config.ts with ENSYDO_CORE=rust) import this for `port`. It loads
 * ensydo-wasm, embedded in the bundle or as crates/dev/cli-kernel.sh built it, before any core
 * module runs (a top-level await every stand-in waits for), then hands each core export its
 * stand-in: the kernel's port where there is one, the real TS where not.
 */
import { install, standIns } from '../../../crates/ensydo-wasm/shim/kernel.ts';
import { loadKernelPackage } from './kernel-pkg';

/** A kernel that can't load fails like any CLI error, not with a stack trace at every command. */
function fail(why: string): never {
  process.stderr.write(`ensydo: ${why}\n`);
  process.exit(1);
}

const pkg = await loadKernelPackage().catch((e: unknown) =>
  fail(`can't load the Rust kernel: ${e instanceof Error ? e.message : String(e)}`),
);
if (!pkg)
  fail(
    'this build of the CLI has no Rust kernel (build it with crates/dev/cli-kernel.sh, then build the CLI again)',
  );
try {
  pkg.glue.initSync({ module: pkg.wasm });
  install(pkg.glue);
} catch (e) {
  fail(`can't start the Rust kernel: ${e instanceof Error ? e.message : String(e)}`);
}
// kernel.ts (data-check) skips its own, smaller error table when this one is in.
(globalThis as Record<symbol, unknown>)[Symbol.for('ensydo.kernelInstalled')] = pkg.glue;
if (process.env.ENSYDO_CORE_REPORT === '1') process.stderr.write('ensydo core: rust\n');

/** The stand-in for `module`'s export `name` (kernel.ts `standIns`): unported ones stay TS. */
export const port = standIns(pkg.glue, 'ts');
