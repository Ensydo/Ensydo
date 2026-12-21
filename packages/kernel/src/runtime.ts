/**
 * Loads the Rust kernel for the generated entry points (dev/gen.ts) in Node: the CLI's embedded
 * build, or the checkout's (crates/dev/cli-kernel.sh, crates/ensydo-wasm/shim/build.sh; `load.ts`),
 * before any export (a top-level await every entry point waits for).
 */
import { install, ports } from './kernel';
import { setPort } from './port';
import { loadKernelPackage } from './load';

const pkg = await loadKernelPackage();
if (!pkg)
  throw new Error(
    '@ensydo/kernel: no kernel build. Build it with crates/ensydo-wasm/shim/build.sh (or crates/dev/cli-kernel.sh)',
  );
// A no-op when the CLI's rust-core.ts has started this glue (initSync returns the instance).
pkg.glue.initSync({ module: pkg.wasm });
install(pkg.glue);

/** `module`'s export `name`, from the kernel (kernel.ts `ports`). */
export const port: <T>(module: string, name: string) => T = ports(pkg.glue);
setPort(port);

/** Settled: the WASM loaded before any export (the top-level await above). */
export const ready: Promise<void> = Promise.resolve();
