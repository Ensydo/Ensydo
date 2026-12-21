import { loadKernelPackage as load, type KernelGlue as Glue } from '@ensydo/kernel/load';

/**
 * What the CLI calls in the Rust kernel's WASM build (rust-core.ts, `ensydo data-check`): ensydo-wasm, the
 * kernel under the TS core's API (crates/docs/wasm-shim.md), each export named
 * `<module>__<export>` after the TS function it ports.
 */
export interface KernelGlue extends Glue {
  /** `sync/open.ts` `openRecords` */
  sync_open__openRecords(jobs: unknown[]): Promise<unknown[]>;
  /** `keys.ts` `openFromUser` */
  keys__openFromUser(sealed: string, senderPublicKey: string, recipient: unknown): Promise<unknown>;
  /** `account.ts` `unlockOnDevice` */
  account__unlockOnDevice(storage: unknown, userId: string): Promise<Uint8Array | undefined>;
}

/** The glue wasm-bindgen wrote and the WASM it loads. */
export interface KernelPackage {
  glue: KernelGlue;
  wasm: Uint8Array;
}

/**
 * The kernel @ensydo/kernel loads (`load.ts`: as `crates/dev/cli-kernel.sh` built it into
 * crates/target), or null when there's none; the same instance its entry points run on. The CLI's
 * bundle replaces `@ensydo/kernel/load` with the kernel it embeds (dev/build.ts).
 */
export const loadKernelPackage = () => load() as Promise<KernelPackage | null>;
