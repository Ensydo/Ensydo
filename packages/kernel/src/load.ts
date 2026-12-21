import { existsSync, readFileSync } from 'node:fs';

/**
 * ensydo-wasm's glue as wasm-bindgen writes it (crates/ensydo-wasm/shim/build.sh,
 * crates/dev/cli-kernel.sh): the loader and the installs `runtime.ts` calls, and the ports, each
 * named `<module>__<export>` after the core export it ports (crates/docs/wasm-shim.md).
 */
export interface KernelGlue {
  initSync(init: { module: Uint8Array }): unknown;
  installErrors(classes: Record<string, unknown>): void;
  installHost(host: object): void;
  installRejoinMoved(fn: unknown): void;
}

/** The glue and the WASM it loads. */
export interface KernelPackage<Glue extends KernelGlue = KernelGlue> {
  glue: Glue;
  wasm: Uint8Array;
}

/** Where a checkout's builds put the kernel: the CLI's (--app) first, then the shim's. */
const BUILDS = ['../../../crates/target/cli-kernel/', '../../../crates/target/shim-pkg/'];

let loaded: Promise<KernelPackage | null> | undefined;

/**
 * The kernel as the checkout built it, or null when it hasn't (Node: the tests, `pnpm dev` of the
 * CLI). Once per process, so every user shares one WASM instance. The CLI's bundle replaces this
 * module with the kernel it embeds (apps/cli/dev/build.ts).
 */
export const loadKernelPackage = (): Promise<KernelPackage | null> => (loaded ??= find());

async function find(): Promise<KernelPackage | null> {
  for (const build of BUILDS) {
    const dir = new URL(build, import.meta.url);
    const wasm = new URL('ensydo_wasm_bg.wasm', dir);
    if (!existsSync(wasm)) continue;
    const glue = (await import(new URL('ensydo_wasm.js', dir).href)) as KernelGlue;
    return { glue, wasm: readFileSync(wasm) };
  }
  return null;
}
