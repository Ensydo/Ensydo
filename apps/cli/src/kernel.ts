import * as core from '@ensydo/kernel';
import type { OpenResult } from '@ensydo/kernel';
import type { Kernel } from './data-check';
import { loadKernelPackage } from './kernel-pkg';
import { CliError } from './session';

/**
 * The Rust kernel as `ensydo data-check` calls it directly: ensydo-wasm's WASM, embedded in a
 * release build of the CLI (dev/build.ts) or, from the source, as crates/dev/cli-kernel.sh built
 * it. The same glue the CLI's own core runs on (rust-core.ts, when built or tested with the shim),
 * which this module only reuses.
 */
export async function loadKernel(): Promise<Kernel> {
  const pkg = await loadKernelPackage();
  if (!pkg)
    throw new CliError(
      'This build of the CLI has no Rust kernel: data-check needs a release build (from source: crates/dev/cli-kernel.sh, then build the CLI again)',
    );
  const { glue } = pkg;
  // A no-op when rust-core.ts has started it already (wasm-bindgen's initSync returns the instance).
  glue.initSync({ module: pkg.wasm });
  // The core's error classes, so the kernel throws what TS would (as the shim's runtime.ts).
  // Not when rust-core.ts has installed the full table (host, errors, repo layer): a smaller one
  // would replace it and lose ValiError and the calendar errors.
  if ((globalThis as Record<symbol, unknown>)[Symbol.for('ensydo.kernelInstalled')] !== glue) {
    glue.installErrors(
      Object.fromEntries(
        Object.entries(core).filter(
          ([, v]) =>
            typeof v === 'function' && (v as { prototype?: unknown }).prototype instanceof Error,
        ),
      ),
    );
  }
  return {
    openRecords: async (jobs) => (await glue.sync_open__openRecords(jobs)) as OpenResult[],
    openFromUser: (sealed, from, recipient) => glue.keys__openFromUser(sealed, from, recipient),
    unlockOnDevice: (storage, userId) => glue.account__unlockOnDevice(storage, userId),
  };
}
