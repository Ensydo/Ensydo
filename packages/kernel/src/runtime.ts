/**
 * Loads the Rust kernel for the generated entry points (dev/gen.ts) and gives each core export its
 * value: the kernel's port where ensydo-wasm has one, the core's TS where not (the shim's
 * `standIns`, as the apps' build-time swap has them: crates/docs/wasm-shim.md).
 *
 * Without a kernel build (a checkout that hasn't run crates/dev/cli-kernel.sh or the shim's
 * build.sh), every export is the core's TS, as the swap's builds are without ENSYDO_CORE=rust;
 * `ENSYDO_KERNEL_TEST=required` (CI's jobs that build the kernel) fails instead. Phase 2 of
 * docs/decisions/2026-12-21-no-typescript-core.md drops the fallback with packages/core.
 */
import { install, standIns } from '../../../crates/ensydo-wasm/shim/kernel';
import { loadKernelPackage } from './load';

const pkg = await loadKernelPackage();
if (!pkg && process.env.ENSYDO_KERNEL_TEST === 'required')
  throw new Error(
    '@ensydo/kernel: no kernel build (crates/dev/cli-kernel.sh or crates/ensydo-wasm/shim/build.sh), and ENSYDO_KERNEL_TEST=required',
  );
if (pkg) {
  // A no-op when the CLI's rust-core.ts has started this glue (initSync returns the instance).
  pkg.glue.initSync({ module: pkg.wasm });
  install(pkg.glue);
}

/** What the exports run on: the kernel, or the core's TS when there's no kernel build. */
export const runsOn: 'rust' | 'ts' = pkg ? 'rust' : 'ts';

/** The value of `module`'s export `name`: its port, or `real` (the core's) where there's none. */
export const port: <T>(module: string, name: string, real: T) => T = pkg
  ? (standIns(pkg.glue, 'ts') as <T>(module: string, name: string, real: T) => T)
  : (_module, _name, real) => real;

/** Settled: the WASM loaded before any export (the top-level await above). */
export const ready: Promise<void> = Promise.resolve();
