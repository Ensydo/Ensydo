import { fileURLToPath } from 'node:url';
import { defineConfig, type PluginOption } from 'vitest/config';

/**
 * ENSYDO_CORE=rust: the CLI's tests on the Rust kernel, through the WASM shim as the CLI's build
 * has it (crates/AGENTS.md, "The WASM shim"; src/rust-core.ts loads crates/target/cli-kernel,
 * which crates/dev/cli-kernel.sh builds). data-check keeps the TS core it compares the kernel to.
 */
async function rustCore(): Promise<PluginOption[]> {
  const core = process.env.ENSYDO_CORE;
  if (!core) return [];
  if (core !== 'rust') throw new Error(`ENSYDO_CORE=${core}: only "rust" is known`);
  const plugin = new URL('../../crates/ensydo-wasm/shim/plugin.ts', import.meta.url).href;
  const { shim } = (await import(/* @vite-ignore */ plugin)) as {
    shim(options: {
      app: boolean;
      runtime: string;
      keepTs: (importer: string) => boolean;
    }): PluginOption;
  };
  return [
    shim({
      app: true,
      runtime: fileURLToPath(new URL('src/rust-core.ts', import.meta.url)),
      keepTs: (importer) => /\/apps\/cli\/src\/data-check(\.test)?\.ts$/.test(importer),
    }),
  ];
}

export default defineConfig({ plugins: await rustCore() });
