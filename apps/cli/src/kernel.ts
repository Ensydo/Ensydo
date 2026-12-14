import * as core from '@ensydo/core';
import type { OpenResult } from '@ensydo/core';
import type { Kernel } from './data-check';
import { loadKernelPackage } from './kernel-pkg';
import { CliError } from './session';

/**
 * The Rust kernel for `ensydo data-check`: ensydo-wasm's WASM, embedded in a release build of the
 * CLI (dev/build.ts) or, from the source, as crates/dev/cli-kernel.sh built it. Loaded only by
 * data-check; nothing else in the CLI runs Rust.
 */
export async function loadKernel(): Promise<Kernel> {
  const pkg = await loadKernelPackage();
  if (!pkg)
    throw new CliError(
      'This build of the CLI has no Rust kernel: data-check needs a release build (from source: crates/dev/cli-kernel.sh, then build the CLI again)',
    );
  const { glue } = pkg;
  glue.initSync({ module: pkg.wasm });
  // The core's error classes, so the kernel throws what TS would (as the shim's runtime.ts).
  glue.installErrors(
    Object.fromEntries(
      Object.entries(core).filter(
        ([, v]) =>
          typeof v === 'function' && (v as { prototype?: unknown }).prototype instanceof Error,
      ),
    ),
  );
  return {
    openRecords: async (jobs) => (await glue.sync_open__openRecords(jobs)) as OpenResult[],
    openFromUser: (sealed, from, recipient) => glue.keys__openFromUser(sealed, from, recipient),
    unlockOnDevice: (storage, userId) => glue.account__unlockOnDevice(storage, userId),
  };
}
