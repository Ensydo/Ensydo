/**
 * How a core export is named in ensydo-wasm, for the shim's plugin (build time) and its stand-ins
 * (run time, `kernel.ts`, also in the browser: no Node imports here).
 */

/** The JS name of a module's export in ensydo-wasm: `sync/engine.ts` `applyPush` → `sync_engine__applyPush`. */
export const portName = (module: string, name: string) =>
  `${module.replace(/\.ts$/, '').replace(/[/-]/g, '_')}__${name}`;
