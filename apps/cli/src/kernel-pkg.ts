import { existsSync, readFileSync } from 'node:fs';

/**
 * What the CLI calls in the Rust kernel's WASM build (rust-core.ts, `ensydo data-check`): ensydo-wasm, the
 * kernel under the TS core's API (crates/AGENTS.md, "The WASM shim"), each export named
 * `<module>__<export>` after the TS function it ports.
 */
export interface KernelGlue {
  initSync(init: { module: Uint8Array }): unknown;
  installErrors(classes: Record<string, unknown>): void;
  installHost(host: object): void;
  installRejoinMoved(fn: unknown): void;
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
 * The kernel as `crates/dev/cli-kernel.sh` builds it into crates/target/cli-kernel, or null when it
 * hasn't. This is the source's way (tests, `pnpm dev`); the CLI's bundle replaces this module with
 * the kernel it embeds (dev/build.ts).
 */
export async function loadKernelPackage(): Promise<KernelPackage | null> {
  const dir = new URL('../../../crates/target/cli-kernel/', import.meta.url);
  const wasm = new URL('ensydo_wasm_bg.wasm', dir);
  if (!existsSync(wasm)) return null;
  const glue = (await import(new URL('ensydo_wasm.js', dir).href)) as KernelGlue;
  return { glue, wasm: readFileSync(wasm) };
}
