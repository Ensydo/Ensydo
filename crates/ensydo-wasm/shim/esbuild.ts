/**
 * The shim for esbuild (plugin.ts does it for Vite): the CLI's build (apps/cli/dev/build.ts) swaps
 * every core module imported from outside packages/core/src for its stand-in, whose exports come
 * from the Rust kernel where ported and the real TS where not (`runtime`: apps/cli/src/rust-core.ts).
 * The same rules as `shim({ app: true })`, but for plugin.ts APP_SHELL: the CLI runs those on the kernel.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'esbuild';
import { coreSrc, isCore, isShell, isTest, kernelSrc, REAL, rel, standIn } from './plugin.ts';

const NS = 'ensydo-shim';
const here = fileURLToPath(new URL('.', import.meta.url));

/**
 * `runtime`: the absolute path of the module that loads the kernel and exports `port`; `keepTs`:
 * importers outside the core that keep the real TS.
 */
export function shimEsbuild({
  runtime,
  keepTs = () => false,
}: {
  runtime: string;
  keepTs?: (importer: string) => boolean;
}): Plugin {
  return {
    name: 'ensydo-shim',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData?.ensydoShimSkip) return undefined;
        if (args.path.startsWith(REAL)) return { path: args.path.slice(REAL.length) };
        if (args.kind === 'entry-point') return undefined;
        // @ensydo/kernel's entry points take their `port` from the CLI's loader (`runtime`).
        if (args.path === '#runtime' && args.importer.startsWith(`${kernelSrc}/`))
          return { path: runtime };
        const resolved = await build.resolve(args.path, {
          resolveDir: args.resolveDir,
          kind: args.kind,
          importer: args.importer,
          namespace: args.namespace === NS ? 'file' : args.namespace,
          pluginData: { ensydoShimSkip: true },
        });
        if (resolved.errors.length || resolved.external) return resolved;
        const file = resolved.path;
        if (!isCore(file) || isTest(file) || isShell(rel(file))) return resolved;
        const importer = args.importer;
        const swaps =
          args.namespace === NS ||
          (!importer.startsWith(`${coreSrc}/`) &&
            !importer.startsWith(here) &&
            !importer.startsWith(`${kernelSrc}/`) &&
            importer !== runtime &&
            !keepTs(importer));
        // Relative to the core, so the bundle holds no path of this machine.
        return swaps ? { path: rel(file), namespace: NS } : resolved;
      });
      build.onLoad({ filter: /.*/, namespace: NS }, (args) => {
        const file = resolve(coreSrc, args.path);
        return { contents: standIn(file, runtime), resolveDir: dirname(file), loader: 'js' };
      });
    },
  };
}
